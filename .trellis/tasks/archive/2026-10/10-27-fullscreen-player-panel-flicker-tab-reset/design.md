# Technical Design

## 1. Architecture

### 1.1 Event contract

把 `LibraryUpdatedPayload` 扩展为：

```ts
export type LibraryChangeImpact = 'catalog' | 'tokens' | 'view';

export interface LibraryUpdatedPayload {
  /** 曲库内容版本：曲目集合或歌词原文/时间轴/投影变化时前进。 */
  revision: number;
  /** token 版本：catalog 变化或 enrich 实际写入 token 时前进。 */
  tokenRevision: number;
  reason: LibraryChangeReason;
  impact: LibraryChangeImpact;
}

export interface LibraryRevisionSnapshot {
  revision: number;
  tokenRevision: number;
}
```

`revision` 继续作为 catalog 缓存归属；`tokenRevision` 只服务 token 派生数据。`view` 事件不推进任何一个版本，但仍广播给歌曲列表刷新。

影响分类只在主进程 `libraryEvents.ts` 决定一次：

- `catalog`：`rebuild` / `index`（有实际变化）/ `remote-import` / `remote-sync` / `remote-reproject` / `remote-delete`
- `tokens`：`enrich`
- `view`：`metadata` / `backfill-durations`

`index` 的“有实际变化”由调用方按摘要判定；`emitLibraryUpdated` 不猜测业务结果。

### 1.2 No-op suppression

| 任务 | 广播条件 | 版本类型 |
| --- | --- | --- |
| auto index | `indexedSongs > 0 || removedSongs > 0` | catalog |
| rebuild | 重建成功 | catalog |
| backfill | `filled > 0` | view |
| enrich | `enriched > 0` | tokens |
| metadata backfill | 至少一行成功写回 | view |
| remote reproject | `projected > 0`（现状保留） | catalog |
| remote import/sync/delete | 成功完成 | catalog |

零变化任务仍保留进度/摘要状态，只是不广播、不推进版本。

### 1.3 Renderer revision store

`useLibraryRevision.ts` 从单一 revision 改为双域版本 + 一次性广播：

```ts
interface CorpusChange {
  catalogChanged: boolean;
  tokensChanged: boolean;
  revision: number;
  tokenRevision: number;
}

onCorpusChanged((change) => { /* 每个缓存按需过滤 */ });
```

- catalog 事件：推进 `revision` 与 `tokenRevision`，广播 `catalogChanged=true, tokensChanged=true`。
- tokens 事件：只推进 `tokenRevision`，广播 `catalogChanged=false, tokensChanged=true`。
- view 事件：不推进版本，不广播缓存失效。
- 事件丢失探测：`GET /api/library-revision` 返回两个版本；`syncCorpusRevision` 分别比较并只广播实际前进的域。

缓存归属：

| 缓存 | 使用版本 | 失效条件 |
| --- | --- | --- |
| `useSongLyrics` | `revision` | catalog |
| `useLyricsMetadata` | `revision` | catalog |
| `useGrammarSidecar` | `revision` | catalog |
| `useTokenization` | `tokenRevision` | catalog 或 tokens |
| `useWordStats` | `tokenRevision` | catalog 或 tokens |

### 1.4 View refresh

`useDerivedDataRefresh`：

- 所有事件仍调用 `refreshSongs()`，保证歌曲标题/时长变化可见。
- 只有 `catalog` / `tokens` 事件调用 `reloadVisibleDerivedData()`；`view` 事件不重取词频统计。
- `remote-delete` 的搜索刷新分支保持不变。

### 1.5 Grammar tab policy

在 `utils/grammarPanel.ts` 增加纯函数：

```ts
shouldResetGrammarTab({ result, isLoading, error }): boolean
```

规则：

- `isLoading === true`：不重置。
- `error !== ''`：不重置，让面板显示错误。
- `result === null` 且不在加载/错误态：可重置（初始化/关闭态）。
- `result.status === 'missing' | 'unsupported'`：重置。
- `result.status === 'ready' | 'invalid' | 'stale'`：保留「语法学习」。

`NowPlayingOverlay` 的 watcher 改为消费该函数，并同时监听 `grammarResult`、`grammarIsLoading`、`grammarError`。`rightTabs` 在 `rightTab === 'grammar'` 时继续显示入口，因此加载态不会把页签本身藏掉。

## 2. Data Flow

```text
index/backfill/enrich/metadata/remote task
  -> 实际写入判定
  -> emitLibraryUpdated(reason, impact, revisions)
  -> IPC library-index-updated
  -> useDerivedDataRefresh
       -> refreshSongs()
       -> applyLibraryUpdatedPayload()
            -> catalog/tokens revision compare
            -> onCorpusChanged(change)
                 -> lyric/metadata/grammar caches: catalog only
                 -> tokenization/wordStats caches: catalog or tokens
       -> reloadVisibleDerivedData() only catalog/tokens
```

探测路径：

```text
GET /api/library-revision
  -> { revision, tokenRevision }
  -> applyLibraryRevisionSnapshot()
  -> 只广播实际前进的域
```

## 3. Compatibility

- 无数据库 schema 变更，不需要重建。
- 事件载荷新增字段；`main`、`shared/types/library.ts`、renderer 类型与测试同步演进。
- `GET /api/library-revision` 响应新增 `tokenRevision`；`apiClient` 类型同步。
- `onLibraryUpdated` 仍是原生面事件，不新增 IPC。
- 现有 `applyCorpusRevision` 保留为测试/兼容入口，语义按“catalog 变化”处理，并同步推进 token 版本。

## 4. Trade-offs

- **双域版本 vs 单一 revision**：双域让 enrich 不再打断语法与歌词，但需要每个缓存明确自己的归属版本；这是本任务的核心收益。
- **view 事件不推进版本**：歌曲标签/时长变化不影响歌词正确性；事件丢失最多晚一次列表刷新，不影响学习面板一致性。
- **catalog 仍硬失效**：真实换库/歌词修改时必须清空，宁可短暂空态，也不展示旧库歌词。
- **语法页签保留加载态**：用户选择了学习面，短暂加载不应被解释为“功能消失”；只有明确无入口才回退。

## 5. Risks

- 若缓存误用 `revision` 而非 `tokenRevision`，enrich 仍会清空语法；代码审查必须逐个核对归属。
- 若 catalog 事件只推进 `revision` 忘记推进 `tokenRevision`，分词缓存会继续吃旧 token；catalog 必须同时推进两者。
- 若探测只更新 `revision` 不更新 `tokenRevision`，事件丢失后 token 数据无法收敛。
- 若把 `view` 事件误判为 catalog，会重新引入闪屏；分类映射只允许在 `libraryEvents.ts` 一份。
- `index` 的零变化判定以 `indexedSongs/removedSongs` 为准；不能用 `scannedSongs` 或文件事件本身代替。

## 6. Rollback

- 主进程事件契约与条件广播可独立回滚；无 schema、无数据迁移。
- renderer 双域缓存可与主进程分开回滚，但必须保持 payload 字段兼容，避免半旧半新。
- 若实机发现 catalog 误判导致陈旧歌词，优先收紧 `catalog` 条件，不得把 catalog 降级成 view。
