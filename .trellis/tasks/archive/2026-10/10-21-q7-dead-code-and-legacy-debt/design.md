# Q7 死代码与历史债务：技术设计

## 1. 边界与总原则

- 只改 renderer 与 main 的既有模块，不新增包、不新增端点、不改 schema。
- 删除类改动必须是“零消费者”的确认结果；有消费者的 `ui/dialog` 不动。
- 缓存类改动遵守 ADR-0018：派生缓存必须与曲库版本同源；旧版本响应不得上屏。
- 行 token 改动只修“时间定位”，不重写译文归并、分词、罗马音或媒体类型判定。

## 2. 删除 `ui/dropdown-menu`

### 现状

`apps/desktop/src/renderer/components/ui/dropdown-menu/**` 内部互相引用，但业务代码与测试零 import。`reka-ui` 仍被 `ui/button`、`ui/dialog`、`ui/select`、`ui/tabs` 等使用，因此只删目录，不动依赖。

### 改动

- 删除整个 `components/ui/dropdown-menu/` 目录。
- 不新增“以后可能用到”的 re-export。
- `change-log/0.52.1.md` 记录删除理由与零引用证据。

## 3. 删除播放器 provide/inject 面

### 现状

`types/ui.ts` 定义 `AudioPlayerState` / `AudioPlayerActions` 与两个 `InjectionKey`；`App.vue` 提供两段 `provide`。全仓没有 `inject` 消费者，实际数据流是 `useViewBindings` 的显式 props 投影（ADR-0022 决策 3）。

### 改动

- `types/ui.ts`：删除两个接口、两个 key；清理因此不再使用的 `InjectionKey`、`Ref`、`SearchHitItem` import（保留 `CSSProperties` 等仍有消费者的 import）。
- `App.vue`：删除 import 与两段 `provide`。
- ADR-0022 追加修订注记：该“壳层公共 API”已移除；组合根从“装配 / 模板绑定 / provide / 挂载引导”收敛为三项。若将来改 view 级 inject 供数，属于新的架构决策，不复用这两个 key。
- `.trellis/spec/frontend/index.md` 与 `state-management.md` 中“组合根四件事”的措辞同步为三项，并注明 provide 面已删除。

## 4. `useWordStats` 迁移到 `useWordDetailPopup`

### 目标形状

```ts
const popup = useWordDetailPopup();

const openWordDetail = async (stat: WordStat, event: MouseEvent): Promise<void> => {
  await popup.openWordPopup(
    {
      surface: stat.word,
      base: stat.word,
      reading: stat.reading,
      pos: stat.pos,
      romaji: stat.romaji
    },
    event
  );
};

const closeWordDetail = popup.closeWordPopup;
```

返回对象继续暴露同名 `detailToken` / `wordDetail` / `isLoadingWordDetail` / `isWordDetailVisible` / `wordDetailPosition`，View 与 `useViewBindings` 零改动。

### 共享 popup 的世代守卫

当前 `useWordDetailPopup` 没有在途请求作废；`useWordStats` 原实现有 `wordDetailSeq`。迁移必须把后者补进共享模块：

- `let requestSeq = 0`。
- 每次 `fetchWordDetail` 开始 `const seq = ++requestSeq`。
- 响应、错误、`finally` 都只在 `seq === requestSeq` 时写状态。
- `resetPopupState()` 自增 `requestSeq`，关闭弹窗时作废在途请求。
- 保留现有 `onBeforeOpen` / `onAfterClose` / `onAfterDismiss` 语义：只在关闭→打开边触发 `onBeforeOpen`；用户主动关闭才走 `onAfterClose`。

### 回归

- 新增 `apps/desktop/tests/word-stats-popup.test.mjs`：stub `/api/word-detail`，用门闸控制第一次响应；连续打开两个词，释放第一个响应，断言最终显示第二个词；关闭后释放迟到响应，断言不再上屏。
- `useWordStats` 不再直接 import `apiGet`；`TokenDetail` 仍用于构造 token。

## 5. `useLyricsMetadata` 挂曲库版本

### 缓存形状

```ts
interface CachedLyricsMetadata {
  metadata: LyricsFileMetadata;
  revision: number;
}
```

`metadataBySongId` 从 `Record<string, LyricsFileMetadata>` 改为 `Record<string, CachedLyricsMetadata>`。

### 读取

- `ensureLyricsMetadata(songId)` 命中条件：条目存在 **且** `entry.revision === getCorpusRevision()`。
- 版本不符：删除该条，按 miss 重新请求。
- 请求开始时记录 `requestRevision = getCorpusRevision()` 与 `requestEpoch = cacheEpoch`。
- 响应返回时只有 `requestEpoch === cacheEpoch && requestRevision === getCorpusRevision()` 才写缓存；否则丢弃（仍返回 payload 给调用方，但不缓存，或返回 null；本设计选择**返回 null**，避免调用方把旧库元信息上屏）。
- `finally` 清 loading 也必须带 epoch/seq 判断，避免旧请求清掉新请求的加载态。

### 曲库变更

- 订阅 `onCorpusChanged`：`cacheEpoch += 1`；清空 `metadataBySongId`、`loadingSongIds`、`errorBySongId`、`pendingRequests`；若 `primarySongId` 非空，立即 `void ensureLyricsMetadata(primarySongId)`。
- 在 `getCurrentScope()` 存在时用 `onScopeDispose` 退订。
- 事件到达时若同一歌曲有在途请求，`pendingRequests.clear()` 允许新请求启动；旧请求由 epoch 守卫丢弃。

### 搜索上下文

本次只自动重取 `primarySongId`。搜索上下文中已选中的命中若在换库时仍处于选中状态，元信息缓存会被清空，面板回到“未加载”态；用户重新点该命中会重新取数。`useSongLyrics` 的同类缓存问题不在本次范围，登记为 residual。

### 回归

- 扩展 `apps/desktop/tests/corpus-revision.test.mts`：
  - 场景 10：同一 `primarySongId`，版本前进后自动重新请求并展示新元信息。
  - 场景 11：旧版本在途响应在版本变化后返回，不得写入缓存。

## 6. `/api/line-tokens` 时间定位

### 现状

`handleLineTokens` 用 `ABS(timestamp - time) < 0.05` 取最多两行；`time` 偏离行时间戳时返回空数组，handler 映射为 404。

### 新定位口径

新增 `apps/desktop/src/main/services/lineTokenLookup.ts`，把“找行”从服务里抽成可单测的纯 DB 查询：

```ts
export interface LyricRow {
  id: number;
  time: number;
  raw_text: string;
}

export function findNearestLineTime(db: SchemaDb, songId: string, time: number): number | null;
export function findLineRowsAtTime(db: SchemaDb, songId: string, lineTime: number): LyricRow[];
export function selectJapaneseAndTranslationRows(rows: LyricRow[]): {
  japaneseRow: LyricRow;
  translationRow?: LyricRow;
};
```

SQL 语义：

1. `findNearestLineTime`：
   ```sql
   SELECT timestamp AS time
   FROM song_lyrics
   WHERE song_id = ?
   ORDER BY ABS(timestamp - ?) ASC, timestamp ASC
   LIMIT 1
   ```
   没有任何行时返回 `null`。
2. `findLineRowsAtTime`：
   ```sql
   SELECT id, timestamp AS time, original_text AS raw_text
   FROM song_lyrics
   WHERE song_id = ? AND ABS(timestamp - ?) < 0.005
   ORDER BY id ASC
   LIMIT 8
   ```
   用 0.005s 聚合同时间戳的日文行与译文行；这个容差只用于“同一行组”，不用于“找行”。
3. `selectJapaneseAndTranslationRows`：沿用现有口径——优先选含假名的行，否则第一行；译文行选另一条不含假名的行。

### 为什么不是“时间所在行（≤ time）”

报告场景是请求 162.8、最近歌词行 163.815。`≤ time` 会返回 162.8 之前的那一行（如果有），而界面实际指向的是 163.815 这一行；因此“精确匹配优先，失败退到最近行”更符合该接口的调用方语义。正常播放路径仍然传精确行时间，最近行只是容错兜底。

### `handleLineTokens` 改动

- `const lineTime = findNearestLineTime(db, songId, time);` 为 `null` 时返回 `null`（保持“整首歌没有歌词行”的 404）。
- `const rows = findLineRowsAtTime(db, songId, lineTime);` 为空时返回 `null`（防御性）。
- `selectJapaneseAndTranslationRows(rows)` 得到 `japaneseRow` / `translationRow`。
- 视频分支的 `pickTranslationTextAtTime(metadata?.entries ?? [], lineTime)` 改用 `lineTime`，而不是原始 `time`。
- 响应 `time` 仍为 `Number(japaneseRow.time)`，即目标行时间。

### 回归

- 新增 `apps/desktop/tests/line-token-lookup.test.mjs`：临时 SQLite 夹具，覆盖
  - 精确时间命中；
  - 162.8 → 163.815 的最近行命中；
  - 同时间戳日文 + 译文配对；
  - 空库返回 `null`；
  - 时间早于第一行时返回第一行（最近行语义）。

## 7. 文档与版本

- 新增 `change-log/0.52.1.md`：按用户视角写“词详情弹窗竞态修复 / 歌词元信息换库自愈 / 分词面板在非整秒时间不再 404 / 死代码清理”；列出验证与 residual。
- ADR-0019：`useWordStats` 第二份实现标记为已清偿。
- ADR-0022：provide/inject 债务标记为已移除，并说明组合根三项职责。
- ADR-0023：`line-tokens` 404 与 `useLyricsMetadata` 版本债标记为已清偿；补 `useSongLyrics` residual。
- `docs/glossary.md` 的“派生缓存失效”补 `useLyricsMetadata`。
- root / desktop 版本 `0.52.1`；`tests/check-packaged-desktop.mjs` 期望版本同步。

## 8. 风险与回滚

| 风险 | 处置 |
| --- | --- |
| 删除 provide 后未来想用 inject | 这是一次显式架构选择；若将来改 view 级供数，另立 ADR，不复用旧 key。 |
| `useWordDetailPopup` 世代守卫改变 `useTokenization` 的行为 | 守卫只丢弃更旧请求，正常单请求路径不变；`useTokenization` 保留自己的 `fetchAbortController` 陈旧守卫。 |
| 元信息缓存自动重取造成额外请求 | 只在曲库版本前进时触发一次；同曲重复事件由 `pendingRequests` 与版本判断合并。 |
| 最近行兜底在极快歌词中选到邻行 | 该接口的调用方传目标行时间；正常播放仍传精确行时间。0.005s 只用于同时间戳组，不扩大找行范围。 |
| 旧版本在途响应返回 null 导致面板短暂空态 | 新版本请求会立即启动；空态只持续到新请求返回。 |

回滚：本次无 schema、无数据迁移、无依赖变更；按 commit 整体 `git revert` 即可。删除的 `dropdown-menu` 可从 Git 历史恢复，但不应恢复。
