# ADR-0018: 曲库版本——派生数据缓存必须随曲库变化失效

- 状态：已接受（2026-09-12）

> **修订注记（2026-11-27）**：后续演进中，`useGojuuon` 已随 ADR-0048 移除五十音独立页面而退出；曲库版本也已演化为双域版本（`revision` + `tokenRevision`）并携带影响域字段 `impact`（`catalog` / `tokens` / `view`），用于按影响域精确作废派生缓存。

## 背景

用户报告：音乐库路径由旧的 `D:\Music\jp` 重建为新的 `F:\music\jp` 后，「歌词统计」页仍然显示旧路径下的单词数据（重启应用才恢复）。

### 后端是干净的（先排除）

| 环节 | 事实 |
|---|---|
| 数据库位置 | 与音乐库路径无关，恒为 `<repo>/data/okashi.sqlite`（`workspaceConfig.getWorkspacePaths`，仅 `OKASHI_DB_PATH` 可改）。换库 = 同一个库文件被重建覆盖，不是"另一个库" |
| 重建路径来源 | 桌面端重建经 env 把当前 `audioDirs/lyricsDirs` 传给 CLI（`libraryIndexer.runRebuildWithPaths`：`OKASHI_AUDIO_DIR`/`OKASHI_LYRICS_DIR`），因此"UI 改路径 → 重建"扫的就是新路径 |
| 重建后服务 | `launchLibraryRebuildTask` 完成即 `initializeServices()` 重建 `searchService`，`getWordStats` 走新实例 |
| 查询本身 | `SqliteSearchService.wordStats` 每次调用新开只读连接、结束即关，无连接级/语句级缓存（`packages/search/src/index.ts`） |

结论：**应用重启后数据就对**——说明陈旧数据不在库里，也不在主进程，而在 renderer 的内存缓存里活过了整个会话。

### 根因：缓存归属只描述"查询什么"，没描述"查的是哪个曲库"

1. **缓存键不含曲库身份**：`useWordStats` 以 `${scope}|${pos}|${songIds.join(',')}` 为缓存键（`useWordStats.ts` 的 `buildSignature`）。`scope=library` 时 `songIds` 恒为空 → 换库前后签名**完全一致**（都是 `library|content|`），`loadStats` 直接走缓存命中分支返回旧 payload。
2. **没有任何失效入口**：`onLibraryUpdated` 在 renderer 侧的唯二处理是 `refreshSongs()`（App.vue 的 `onMounted` 订阅）——曲库变更只刷新歌曲列表，派生的统计/单词全集/分词行从不失效。
3. **同类缓存一并陈旧**：
   - `useGojuuon.entriesLoaded`：生命周期布尔门（"首次进入页面拉一次"），同样与曲库无关；
   - `useTokenization.tokensCache`：键为 `songId:time`。**songId 是相对扫描根的路径**（`scanner.normalizeSongId`），换库后同一个 songId 可能指向另一首歌 —— 这不是"陈旧"，是**串味**（把上一库的歌词行/分词贴到新库的歌上）。
4. **事件本身还缺一块**：`triggerEnrichTokens`（两阶段入库 phase 2，把兜底 token 换成真实 token，直接影响统计口径）退出时**不发** `library-index-updated`——即便加了失效逻辑，富化完成也不会通知前端。
5. **重建中途读库会读到半量数据**：`rebuild()` 先 `DELETE` 全部 `lyric_tokens/song_lyrics/song_state`，再按 `commitEverySongs` 分批写回。重建期间查询得到的是"部分曲库"的统计（词条数、占比全错），此前统计页对此毫无防护。

控制组实测（`apps/desktop/tests/corpus-revision.test.mts`，场景 2）：换库后再次进入统计页 —— 请求数不变（仍 1 次），榜首仍是旧库的「君」。这就是 bug 的完整机制。

## 决策

**引入「曲库版本」作为派生数据的缓存归属维度，并给失效提供"事件 + 探测"双通道。**

1. **主进程持有曲库版本**（`main/services/libraryEvents.ts`）：会话内单调递增计数，`emitLibraryUpdated(reason)` 每次自增并广播 `{ revision, reason }`。`reason ∈ {index, rebuild, enrich, backfill-durations, metadata}` 仅用于排查，缓存判定只看 revision 是否前进。事件与版本严格一一对应（"发出事件"即"版本前进"）。
2. **事件载荷透传到 renderer**：`libraryEvents → main/index.ts → IPC 'library-index-updated'（带 payload）→ preload.onLibraryUpdated`。同时 `triggerEnrichTokens` 退出（code 0）补发 `enrich` 事件，补齐 phase 2 的静默变更。
3. **主动探测兜底**（不依赖事件送达）：新增 IPC `library-revision` 与 HTTP `GET /api/library-revision`（浏览器模式）；renderer 在**进入派生数据页面前**对一次版本（`syncCorpusRevision`）。事件在窗口未就绪等极端情形可能丢失，探测保证"回到页面时版本一定是对过的"。
4. **renderer 单一权威副本 + 失效广播**（`renderer/composables/useLibraryRevision.ts`）：
   - 缓存条目记录**取数时的版本**，命中条件从"签名相同"改为"签名相同 **且** 版本相同"；
   - 版本前进 → `onCorpusChanged` 广播，`useWordStats`（清 statsCache）、`useGojuuon`（清 entries 门与歌词缓存）、`useTokenization`（清 tokensCache）各自作废；
   - 缓存条目版本不符时按 miss 处理（顺手删除该条）。
5. **拉取期间版本再次前进 → 丢弃响应**：`loadStats` 记录发起时的版本，响应回来若版本已变，则**不入缓存也不上屏**（半截数据不得冒充新库数据）。
6. **版本只前进不回退**：探测只在 `revision >` 本地时采纳；迟到事件（`revision <` 本地）忽略。避免乱序事件把已失效的缓存"复位"回去。
7. **重建进行中不取统计**：重建期间 `lyric_tokens` 正在被整表重写，取到的是半量数据。此时统计页改展示"曲库正在重建索引，词频统计将在完成后自动更新"，并跳过请求；重建结束（版本前进或 `isRebuilding` 落回 false）自动补取。
8. **变更后自动刷新"正在看的"派生数据**：renderer 收到事件时若正停在「歌词统计」/「五十音」，就地重载（歌曲列表刷新沿用既有行为）。

**明确放弃的替代方案：**

- **以音乐库路径作缓存键**：路径没变而内容变了（新增/删除/改词）同样要作废，还得让 renderer 额外同步一份路径状态；曲库版本是更小的公共因子。
- **把曲库版本持久化进 DB**：renderer 派生缓存本就是会话级对象，跨重启不存在"与旧版本比较"的场景；持久化只增加 schema 与 CLI 面的改动。
- **只做"事件到达即清缓存"，不做探测**：事件丢失时缓存会带着旧版本号被长期复用（回到页面也不会自纠），正是本次要根除的形态。
- **只做统计页的局部补丁**：`useGojuuon` / `useTokenization` 的同类（含串味）问题会原样保留。

## 影响

**优点：**

- 「换库后前端仍显示旧库数据」这一类问题有了统一的不变量：*派生缓存必须与曲库版本同源*；新页面接缓存时只需订阅 `onCorpusChanged` 并给条目记版本。
- 事件缺失不再是正确性前提：探测通道让"回到页面"成为一次自校验。
- 顺带修掉两个既有静默问题：phase 2（enrich）完成不再无声；重建中途的半量统计不再上屏。
- 串味风险（`tokensCache` 以 songId 为键）被一并消除。

**代价/行为变化：**

- 曲库变更后，正在看的统计/单词全集会多一次全量重取（词频统计约 1.5MB）。版本按"事件"前进，而事件包含不影响词表的完成点（`backfill-durations`、`metadata` 后台补全），因此一次完整流程（索引→时长回填→元数据补全→富化）可能触发 2~4 次；选择"版本随事件统一前进"而非"按 reason 分类 bump"，是为了避免"新增了某个变更点却忘了分类"这种更贵的错误。若日后觉得浪费，可按 reason 收窄——但需同时收紧"事件与版本一一对应"这条不变量。
- 统计页在重建期间显示"重建中"而非旧数据（此前是无声展示旧库数字）。
- 新增两条接口（IPC `library-revision`、HTTP `/api/library-revision`）与一个事件载荷字段；`onLibraryUpdated` 回调签名由 `()` 变为 `(payload)`（preload / env.d.ts 同步）。

**遗留（未纳入本次）：**

- **DB 不记录"索引来源路径"**：手工改 `data/settings.json` 或裸跑 CLI `rebuild`（不读 settings.json，历史上会把索引清空）后，索引内容与当前设置的路径可能不一致，UI 无从识别。修法是给库加一份 provenance（`meta` 表：audio_dirs/lyrics_dirs/last_revision）并在设置页提示"索引与当前路径不一致，建议重建"——涉及 schema 与 CLI，独立评估。
- **桌面端无测试框架**：本次以 `apps/desktop/tests/corpus-revision.test.mts`（假后端驱动真实 composable，9 个场景）验证缓存失效行为，未落地为常驻测试。长期应给 `apps/desktop` 配一个 renderer 侧的 `node:test` 入口。（ⓘ 0.37.x：该脚本已归位 `apps/desktop/tests/` 并配 `pnpm check:corpus-revision` 入口；renderer 侧 `node:test` 入口亦已存在（`pnpm check:renderer`），本脚本保持脚本式断言。）
