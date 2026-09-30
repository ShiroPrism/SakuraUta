# 执行计划 — Renderer 业务请求收敛

> **执行状态（2026-09-30）**：步骤 0–4、6、7 **已完成**，7 个 commit（`0f7eef6`…`ac2a2bf`）。
> 步骤 5（门禁登记）已按设计**只登记不启用**，启用动作移交子任务 2 的步骤 4。
> 全部验证结论见 `baseline.md` §实机验证记录（含 3 项未能实机验证的项及其间接证据）。
> ⚠️ 步骤 3.3 的「删死 AbortController」经核实**是审计误判**，已作废并改为保留 + 加注释（见 prd.md R6）。

**顺序声明**：本子任务是收口批次的第 1 项，无前置依赖。第 5 项（`09-30-docs-drift`）必须在本子任务落地之后执行。

**提交纪律**（Q8 = b）：纯移动 / 新建文件单独一个 commit；能力扩展一个 commit；逐文件收敛按逻辑分组；文档一个 commit。严禁把重命名与内容修改混在同一 commit。

---

## 步骤 0 — 前置基线（必须先做，否则无法证明「零行为改变」）

- [ ] 0.1 `git status` 确认工作区干净
- [ ] 0.2 跑 `pnpm typecheck && pnpm test && pnpm check:architecture && pnpm --filter @okashi/desktop build`，记录**基线全绿**
- [ ] 0.3 启动 `pnpm dev:desktop`，用 CDP（`127.0.0.1:9222`）逐页截图 + 抓 console，作为收敛前的对照基线
- [ ] 0.4 记录六条曲库路径错误文案的**逐字**内容（触发方式见 `apps/desktop/AGENTS.md` §验证重点），存进本任务目录备查

**Review gate**：基线不绿就停下来先修基线，不要带着红开始改。

## 步骤 1 — apiClient 能力扩展

- [ ] 1.1 `ApiError` 增加只读 `detail: string | null`；`message` 在有 detail 时**就是** detail（不拼前缀）
- [ ] 1.2 `request<T>` 在 `!ok` 分支先 best-effort `response.json()` 取 `{error}`，读不到则 `detail = null` 并回落原 message 格式
- [ ] 1.3 确认无需改动即可支持 POST / DELETE（`RequestInit` 已透传）
- [ ] 1.4 `pnpm typecheck` + 手动核对：现有 4 个 apiClient 消费者（`useSearch` / `useGojuuon` / `useLibraryRevision` / `useWordStats`）在无 detail 时 message 与改动前**逐字相同**

**Commit**：`feat(desktop): apiClient 透传服务端错误文案`

## 步骤 2 — 新建 `coverUrl.ts`（纯新增，零行为改变）

- [ ] 2.1 参照 `audioUrl.ts:8-9` / `mediaUrl.ts:11-12` 的形态新建 `renderer/utils/coverUrl.ts`
- [ ] 2.2 改 `useNowPlaying.ts:76`、`SongListPanel.vue:433`、`useAppearance.ts:47` 三处引用
- [ ] 2.3 `grep -rn "cover-file" apps/desktop/src/renderer` 应只命中 `coverUrl.ts`
- [ ] 2.4 实机核对：封面在歌曲列表、正在播放浮层、设置页背景三处都正常显示（`useAppearance.ts:47` 是 CSS 上下文，重点看转义）

**Commit**：`refactor(desktop): cover-file URL 收敛为 coverUrl.ts`

## 步骤 3 — 逐文件收敛直接 fetch（按风险从低到高分组）

每组做完立刻 `pnpm typecheck` + 实机点一遍该组覆盖的界面。

- [ ] 3.1 **低风险只读组**：`useNowPlaying.ts:33`、`useLyricsMetadata.ts:67`、`useWordDetailPopup.ts:65`、`useSongList.ts:70`、`AnkiCardModal.vue:222`
      ⚠️ `AnkiCardModal.vue:222` 是**组件内**的裸 fetch（不是 composable），且硬编码 `localhost:3001`；只改 transport，不动组件其余逻辑（该组件属子任务 2 的界面范围，但这一行是纯 renderer 传输问题，在本子任务收）
- [ ] 3.2 **重复实现组**（R3）：`useSongLyrics.ts:36` → `apiClient.songLines`；`useAudioPlayer.ts:299` + `useVideoPlayer.ts:217` → `apiClient.updateSongDuration`
      ⚠️ 先核对 `{lines}` envelope 处理是否一致（见 design.md §3），不一致时以 `useSongLyrics` 现有行为为准
- [ ] 3.3 **缓存/守卫密集组**：`useTokenization.ts:90`（保留 404→null 与曲库版本失效）、`useWordStats.ts:204`（保留 `wordDetailSeq`）
      ⚠️ **原计划的「删掉 `:61,126-129` 的死 AbortController」已作废**：实施时核实该 controller 的 signal 虽未接进 fetch，但 `:149` 用它做陈旧响应守卫（旧请求被更晚一次顶掉后不写 `lineTokens`），**不是死代码**。实际处置 = 保留 + 加注释，防止后人（或后一个 agent）再次误判。审计的这条结论有误，已记入 `closure-notes.md` §债务。
- [ ] 3.4 **错误文案敏感组**：`useSettings.ts:124,137,200,338`、`useDictionaries.ts:28,45,81,99`
      ⚠️ 改完**立刻**用步骤 0.4 的记录逐字比对六条曲库路径错误文案
- [ ] 3.5 **轮询组**：`useTtsEngine.ts`（9 处）、`useTokenizerDictionaries.ts`（3 处）、`useSettings` 的 750ms 重建轮询
      ⚠️ `useTtsEngine` 收敛后删除本地 `readErrorMessage`（`:22-25`），改取 `ApiError.detail`
- [ ] 3.6 **分词组**：`useTokenizer.ts:166,198`

**Commit**：每组一个 commit，message 形如 `refactor(desktop): <组名> 业务请求收敛到 apiClient`

## 步骤 4 — hostname 收网

- [ ] 4.1 `grep -rn "localhost:3001" apps/desktop/src/renderer` 必须零命中
- [ ] 4.2 `grep -rn "fetch(" apps/desktop/src/renderer` 逐条对照 prd.md §合法例外清单，**每一条**都要能归入 1–5 之一；不能归入的就是漏收
- [ ] 4.3 **Electron 实机**为主门禁（产品运行环境）；`pnpm dev:desktop:browser` 只作为开发辅助环境的加载冒烟，确认无 `::1` 相关的**加载期**失败

**Commit**：并入步骤 3 的最后一个 commit（无独立文件变更则不单独提交）

## 步骤 5 — 门禁登记（**不启用**，见 design.md §5）

- [ ] 5.1 在 `../09-30-arch-closure/closure-notes.md` §ADR-0039 素材 追加：`no-ipc-business-search` 的目标形态（白名单 `pick-*` / `window-*` / `on*` / `get-app-info`），以及「必须在 Anki IPC 删除后才能启用」这一顺序约束
- [ ] 5.2 **本步骤不改 `tests/check-architecture.mjs`**

## 步骤 6 — 文档失效点登记（交给子任务 5 执行）

- [ ] 6.1 追加到 `closure-notes.md` §文档失效点：
      - `.trellis/spec/frontend/state-management.md:96-100` —— 声称 preload 暴露 `search` / `wordStats` / `resolveAudioPath` / `getLibraryRevision`，四者**均不存在**；`:99` 还写 `localhost:3001`
      - `apps/desktop/AGENTS.md` §验证重点「改传输 / handler / apiClient」条 —— 需补入媒体字节例外清单（`audioUrl` / `mediaUrl` / `coverUrl` / `POST /api/tts/speak`）
- [ ] 6.2 追加新发现的清单外违规到 §债务（若有）

## 步骤 7 — 验收

- [ ] 7.1 `pnpm typecheck && pnpm test && pnpm check:architecture`
- [ ] 7.2 `pnpm --filter @okashi/desktop build`
- [ ] 7.3 `pnpm check:app-shell -- --cdp`（dev 实例在跑时）：七页导航 + 控制台零 error
- [ ] 7.4 `pnpm dev:desktop:browser`：**仅做开发辅助环境的最低可用性检查** —— 页面能加载、控制台无 error。**不逐功能验收**（父 PRD §环境定位 / Q36：浏览器模式不是产品运行目标）。若发现某功能在浏览器模式下不可用，只在 `closure-notes.md` 记一行，**不作为失败判据、不为它加代码**
- [ ] 7.5 实机回归：搜索 → 点命中播放 → 歌词联动 → 五十音（含单句试听）→ 词频 → 词典弹窗（含插曲式暂停恢复）→ 设置页保存并重建 → 分词调试页 → 视频播放面板
- [ ] 7.6 六条曲库路径错误文案逐字比对通过
- [ ] 7.7 与步骤 0.3 的基线截图/console 对照，确认无回归
- [ ] 7.8 `grep -rn "arch-gate:allow-" apps/desktop/src` 零命中（不得留豁免）

**Review gate**：7.1–7.8 全过才能标记子任务完成。任一项红 → 回滚该组 commit 重来，不要带红前进。

## 回滚点

| 回滚点 | 动作 |
| --- | --- |
| 步骤 1 后出问题 | `git revert` apiClient commit；所有调用点尚未改动，影响面为零 |
| 步骤 3 某一组出问题 | 只 revert 该组 commit，其余组保留 |
| 六条文案比对失败 | 立即 revert 步骤 3.4，重新核对 `ApiError.message` 的构造（design.md §1 的前缀陷阱） |
| 浏览器模式出现新 error | 检查是否有调用点依赖了 `localhost` 与 `127.0.0.1` 的差异（CORS allowlist `apiServer.ts:72` 含 `localhost:5173` / `127.0.0.1:5173` / `null`） |
