# 执行计划 — Anki 收敛到 HTTP-first

**顺序声明**：本子任务是收口批次的第 2 项。
- **硬前置**：子任务 1（`09-30-renderer-apiclient`）的**步骤 1**（`ApiError.detail`）必须已落地，否则 R1 的错误文案无法逐字透传。子任务 1 的其余步骤不阻塞本子任务。
- 本子任务负责**启用**子任务 1 推迟的 `window.okashi` 白名单 gate。
- 第 5 项（`09-30-docs-drift`）必须在本子任务之后执行。

**关键提交纪律**：每个 commit 自身必须是**可运行状态**——不允许出现「main 已删 IPC 但 renderer 还在调 IPC」或反之的中间 commit（design.md §9）。因此新增 HTTP 路由与删除 IPC 必须在**同一个 commit** 里完成对齐，或严格按「先加新路径 → 切换调用方 → 删旧路径」三步且每步都可运行。

---

## 步骤 0 — 前置核验

- [ ] 0.1 确认子任务 1 步骤 1 已落地：`ApiError` 有 `detail` 字段
- [ ] 0.2 `git status` 干净；跑 `pnpm typecheck && pnpm test && pnpm check:architecture && pnpm --filter @okashi/desktop build` 记录基线全绿
- [ ] 0.3 **实测 Anki 现状**（Electron 模式）：提交一张卡片，记录 ①成功文案 ②AnkiConnect 未启动时的文案 ③重复提交时的文案，**逐字**存进本任务目录。这是收敛后的比对基准
- [ ] 0.4 （**观察项，非门禁**）浏览器模式现状：`useAnki.ts:152/177` 发的是 `SentAudio: ''`，即无音频。按父 PRD §环境定位（Q36），浏览器模式不是产品运行目标，**不需要为它取基线、不需要截图存证**；记下这个事实即可，它只用于解释「为什么那 170 行第二实现可以整段删掉」
- [ ] 0.5 核验 `apiServer.ts:367` 附近是否显式设置过 http server timeout（design.md §3）；记录最坏 ffmpeg 切片时长
- [ ] 0.6 对 design.md §6 删除清单里的**每个符号**做一次全仓 grep，把实际消费者数记进本任务目录（不要只信审计结论）

**Review gate**：0.3 的三条文案没记录下来就不要往下走——它们是唯一的验收基准。

## 步骤 1 — 新增 HTTP 路由（纯新增，零行为改变）

- [ ] 1.1 新建 `main/handlers/ankiHandlers.ts`，照 `queryHandlers.ts:7-58` 形状：URL 前缀自匹配 → `parseJsonBody` → 形状校验 400 → 委派 → 200 + JSON → catch 500
- [ ] 1.2 在 `apiServer.ts` 顺序链加 `if (await handleAnkiRoutes(req, res, ctx)) return;`，ctx 注入 `ankiService` 与 `getCurrentDbPath()`（照 `apiServer.ts:308` → `mediaHandlers.ts:472` 的既有做法）
- [ ] 1.3 错误模型严格按 design.md §1：领域结果一律 `200 + AnkiSubmitResult`，只有 400（body 非法）/ 500（未预期）用非 200
- [ ] 1.4 **此时 IPC 路径仍然存在且仍是 renderer 的默认路径** —— 应用可正常运行
- [ ] 1.5 `pnpm typecheck` + 手动 `curl -X POST http://127.0.0.1:3001/api/anki/cards` 打一次合法 body 与一次非法 body，核对 200/400 与 body 形状

**Commit**：`feat(desktop): 新增 POST /api/anki/cards（Anki 业务通道 HTTP 化第一步）`

## 步骤 2 — 切换 renderer 调用方 + 删死链 + 删 IPC（一个可运行的原子 commit）

- [ ] 2.1 `useAnki.ts`：`submitCard` 改为走 apiClient 的 `POST /api/anki/cards`；错误取 `ApiError.detail ?? ApiError.message`；删除 `window.okashi?.ankiSubmitCard` 守卫
- [ ] 2.2 删除 `useAnki.ts:37-210` 的浏览器模式第二实现、`:42` 的 `callAnkiConnect`、`:229`/`:253` 的二选一分支、`:252-267` 的 `checkAnkiConnect`
- [ ] 2.3 保留 `useAnki` 的 UI 状态机与 `AnkiModalTarget` 语义不动
- [ ] 2.4 删 `main/index.ts:153-175` 三条 `ipcMain.handle('anki-*')`
- [ ] 2.5 删 `preload.ts:24-32` 三个桥接 + `env.d.ts:22-24` 三条声明
- [ ] 2.6 删 `shared/types/anki.ts` 的 `AnkiLyricLine`、`ankiService.checkAnkiAvailable:47`（**仅当步骤 0.6 确认零消费者**）
- [ ] 2.7 同步 renderer 调用方（`App.vue:645,1011-1023,186-195`、`SongHitsCard.vue:84,154`、`SearchResultsPanel.vue:60`、`NowPlayingOverlay.vue:49`、`PlaybackQueueList.vue:23`、`SearchView.vue:29`、`useViewBindings.ts:101,371-411`）
- [ ] 2.8 `pnpm typecheck` 必须绿——类型系统是这一步的主要安全网，三方（main / preload / renderer）不一致会立刻暴露

**Commit**：`refactor(desktop)!: Anki 业务通道收敛到 HTTP，删除 IPC 与浏览器模式第二实现`
（`!` 标记：这是 breaking change 级别的传输替换，change-log 必须记）

## 步骤 3 — 消灭 DB 路径第二真相

- [ ] 3.1 删 `main/index.ts:35,37-40,42-50,69`（`dbPath` / `getAppRoot` / `resolveDesktopDbPath`）
- [ ] 3.2 确认 Anki handler 经 ctx 拿到的 dbPath 与 `mediaHandlers.ts:472` **同源**
- [ ] 3.3 `grep -rn "okashi\.db" apps/desktop/src packages/*/src` → **零命中**
- [ ] 3.4 `grep -rn "new Database" apps/desktop/src/main` → 仍**只命中** `services/indexDb.ts`
- [ ] 3.5 `grep -rn "getAppRoot\|resolveDesktopDbPath" apps/desktop/src` → 零命中
- [ ] 3.6 实机验证：设置页换一个曲库根并保存 → 提交 Anki 卡片 → 音频取自**新库**解析出的路径（证明 Anki 现在真的跟随 `settings.json`）

**Commit**：`fix(desktop): Anki 索引库路径改用统一 workspace 解析，删除最后一处 DB 路径第二真相`

## 步骤 4 — 启用门禁

- [ ] 4.1 `tests/check-architecture.mjs`：把 `no-ipc-business-search` 改为 `window.okashi` 白名单断言（白名单 `pick-*` / `window-*` / `on*` / `get-app-info`）
- [ ] 4.2 `pnpm check:architecture` 全绿，且 `grep -rn "arch-gate:allow-" apps/desktop/src` **零命中**（不得用豁免放行）
- [ ] 4.3 `fluent-ffmpeg` 盲区：**不改规则**，改为在 `closure-notes.md` §ADR-0039 素材 记明「ffmpeg 是已批准的 main 侧子进程，gate 正则不覆盖 `fluent-ffmpeg`，这是已知且接受的盲区」

**Commit**：`test(arch): window.okashi 白名单门禁（IPC 只承载原生面）`

## 步骤 5 — 测试

- [ ] 5.1 在 `apps/desktop/tests/` 新增**环境无关**的 handler 形状测试：stub 掉 `ankiService`，断言 ①合法 body → 200 + `AnkiSubmitResult` 形状 ②非法 body → 400 + `{error}` ③service 抛错 → 500 + `{error}`。**不触网、不触真实 Anki**
- [ ] 5.2 若该测试需要根 `package.json` 入口才能被发现，按 AGENTS.md 规则加入口（`apps/desktop/tests/` 下现有 4 个测试的运行方式先照抄）
- [ ] 5.3 `pnpm test` 全绿

**Commit**：`test(desktop): Anki HTTP handler 形状测试（环境无关）`

## 步骤 6 — 文档失效点与 ADR 素材登记

- [ ] 6.1 追加到 `../09-30-arch-closure/closure-notes.md` §文档失效点：
      - `.trellis/spec/frontend/state-management.md:98` —— 「Anki 三个方法」已不存在
      - `apps/desktop/AGENTS.md` §目录结构 —— `services/ankiService.ts` 的下游从 IPC handler 变成 HTTP handler；§验证重点「改传输 / handler / apiClient」条需补 Anki
      - `apps/desktop/AGENTS.md` §本地约定 —— `window.okashi` / HTTP API / Renderer 类型声明三方一致的清单里 Anki 已移到 HTTP 侧
- [ ] 6.2 追加到 §ADR-0039 素材：
      - Anki 为什么必须从 IPC 迁走（ADR-0038:36 的 IPC 保留清单是**封闭的**且不含 Anki → 代码与 ADR 矛盾）
      - 为什么 `pick-library-directory` 留下（原生系统对话框 = 决策 3 的原生面）
      - 为什么领域失败返回 200 而不是 4xx（design.md §1）
      - 为什么不补 legacy `okashi.db` fallback（Q21 理由 + `data/` 实测）
      - ffmpeg 子进程为什么是被批准的例外
      - 为什么 Anki 只做 handler 形状测试而不做端到端测试（design.md §8）
      - 浏览器模式获得音频 = 已批准的行为改变例外之一
- [ ] 6.3 追加新发现的清单外违规到 §债务（若有）

## 步骤 7 — 验收

- [ ] 7.1 `pnpm typecheck && pnpm test && pnpm check:architecture`
- [ ] 7.2 `pnpm --filter @okashi/desktop build`
- [ ] 7.3 **实机 Electron**：重复步骤 0.3 的三个场景，文案与 0.3 记录**逐字一致**；笔记带音频
- [ ] 7.4 `pnpm dev:desktop:browser`（**开发辅助环境，最低可用性检查**）：页面能加载、控制台无 error。⚠️ 按父 PRD §环境定位（Q36），**Anki 在浏览器模式下能否提交、是否带音频一律不作为验收标准**；实测到什么就记进 `closure-notes.md`，不为它加代码、不为它保留分支
- [ ] 7.5 设置页「浏览 collection.media 目录」仍走原生对话框且可用
- [ ] 7.6 prd.md §Acceptance Criteria 的每条 grep 断言逐一执行并记录结果
- [ ] 7.7 `pnpm check:app-shell -- --cdp`：七页导航 + 控制台零 error
- [ ] 7.8 回归搜索 → 点命中 → 入队播放 → 从命中条目提交 Anki 卡片（覆盖 `SongHitsCard.vue:154` 路径）

**Review gate**：7.3 的文案比对是硬门禁。任何一条文案变了 → 检查 `ApiError.message` 构造（子任务 1 design.md §1 的前缀陷阱）与 design.md §1 的状态码映射，修好再前进，**不要改基准记录来"通过"**。

## 回滚点

| 回滚点 | 动作 |
| --- | --- |
| 步骤 1 后 | 直接 revert；IPC 路径未动，应用完全正常 |
| 步骤 2 后出问题 | revert 步骤 2 的**整个** commit（它是原子的，不能部分 revert，否则出现 renderer/main 断裂态） |
| 步骤 3 后 Anki 找不到音频 | 核对 ctx 注入的 dbPath 是否真的等于 `getCurrentDbPath()`；确认 `data/settings.json` 的曲库根与实机一致 |
| 步骤 4 gate 变红 | 说明 `window.okashi` 上还有白名单外的业务成员——**这是真发现，不要加豁免**，回去查是哪个符号漏删 |
