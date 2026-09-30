# 执行计划 — 文档与架构规则漂移清理

**顺序声明（硬约束）**：本子任务是收口批次的**第 5 项，必须最后执行**（Q35 = a）。
前置：`09-30-renderer-apiclient`、`09-30-anki-http-first`、`09-30-tts-engine-lifecycle`、`09-30-search-recall-single` **全部已落地**。
理由：子任务 1/2 会改变 `window.okashi` 面，子任务 4 会让 `packages/search/README.md:41-43` 失效。先改文档会被后面的代码改动再改一次。

**提交纪律**：注记类 / 当前规范类 / 新建类各自成 commit。**每步之后**跑 `git diff --stat change-log/ docs/architecture-audit-2026-09-29.md .trellis/tasks/archive/` 确认冻结区未被触碰。

---

## 步骤 0 — 前置确认

- [ ] 0.1 确认四个前置子任务都已完成并通过各自验收
- [ ] 0.2 读 `../09-30-arch-closure/closure-notes.md`，把 §文档失效点 / §ADR-0039 素材 / §债务 三节的全部条目抄成本任务的工作清单
- [ ] 0.3 `git status` 干净；跑 `pnpm typecheck && pnpm test && pnpm check:architecture && pnpm check:search-recall && pnpm --filter @okashi/desktop build` 记录基线全绿
- [ ] 0.4 **核实每一项 R 条目的行号仍然准确**（前四个子任务可能已经移动了行号）。逐条 grep 确认，把实际行号更新进本子任务的 prd.md
- [ ] 0.5 读 `docs/adr/0038-architecture-convergence.md` 与 `0037`、`0018:73` 的既有注记，确认 ADR-0039 的版式与注记风格与仓库一致

**Review gate**：0.4 不做完就动手，会按陈旧行号改错地方。

## 步骤 1 — 当前规范修正：三份 AGENTS.md

- [ ] 1.1 root `AGENTS.md`：R1 的四条（`:57` `test`→`tests`、`:99` 包内 `test/`→`tests/`、「⚠️ 已知未收敛：搜索召回」整段改写、§常用命令补 `check:search-recall`）+ §核心边界补媒体字节例外完整清单
- [ ] 1.2 `packages/AGENTS.md`：R2 的三条（`:7` 删「可 CLI 调用」、`jp-nlp` 职责补召回编排、回归词清单指向门禁）
- [ ] 1.3 `apps/desktop/AGENTS.md`：R3 的六条（**含 `:95,100` 的 `../change-log/*` 坏链** → `../../change-log/*`）
- [ ] 1.4 `grep -rn "可 CLI 调用" packages/AGENTS.md` 零命中
- [ ] 1.5 `grep -rn "\.\./change-log" apps/desktop/AGENTS.md` 零命中，且新链接可解析

**Commit**：`docs(agents): 同步目录改名、召回收敛与 Anki/TTS 新边界`

## 步骤 2 — 当前规范修正：README 与 spec

- [ ] 2.1 root `README.md`：R3 的五条（删 `convert:jmdict:db` 段、补目录树、软化 `:128` 的 rebuild 口径、补 `fetch:dicts`、env 表改为「settings.json 是真源、env 是 override」）
      ⚠️ env 表**不删**，变量仍作为 override 存在
- [ ] 2.2 `packages/search/README.md`：R5 的三条
- [ ] 2.3 `.trellis/spec/frontend/state-management.md:96-100`：R6 的三条，并留下指向 `window.okashi` 白名单 gate 的那句话
- [ ] 2.4 **交叉核验**：把 `state-management.md` 里新写的 `window.okashi` 成员清单与 `apps/desktop/src/preload/preload.ts` 的实际导出**逐一对照**（grep 两边，人工比对）
- [ ] 2.5 `grep -rn "convert:jmdict" README.md package.json` 零命中
- [ ] 2.6 `packages/search/README.md` 不再出现「16 个候选」与 `lt.surface IN`

**Commit**：`docs: 修正 README / search README / 前端 spec 中已失效的架构描述`

## 步骤 3 — 词汇表

- [ ] 3.1 `docs/glossary.md`：R4 的三条修正（`:18` 扩展名、`:60` 子进程→worker_thread + 串行链、`:115` 归档路径）
- [ ] 3.2 `docs/glossary.md` 开头加两份词汇表分工说明 + 互相链接 `CONTEXT.md`
- [ ] 3.3 新增 5 个词条：`业务通道` / `原生面` / `索引族` / `第二真相` / `收口`（写法见 design.md §4，含定义 + 判据 + 反例）
- [ ] 3.4 确认 `docs/glossary.md` 内部不再自相矛盾（`:60` 与 `:33`/`:117` 一致）
- [ ] 3.5 **确认 `CONTEXT.md` 未被修改**（`git diff --stat CONTEXT.md` 为空）

**Commit**：`docs(glossary): 补架构术语定义并写明两份词汇表分工`

## 步骤 3.5 — 环境定位策略落地（R11，Q36）

- [ ] 3.5.1 root `AGENTS.md` §核心边界 增环境定位条（Electron = 唯一产品运行环境 / browser = 开发辅助环境 + 三条推论）；`:69` 命令注释补「开发辅助，非产品运行目标」
- [ ] 3.5.2 `apps/desktop/AGENTS.md:67` 改写：从「业务页可用且控制台 0 error」的**逐功能产品验收**口径，改为**开发辅助环境的最低可用性检查**（能加载 + 控制台无 error + 不逐功能验收 + 不为它维护第二路径）
      ⚠️ 这条是本次策略调整的**关键落点**：正是它的旧口径让 `useAnki.ts:37-210` 那 170 行第二实现被长期当作"必须保留的浏览器模式支持"
- [ ] 3.5.3 `apps/desktop/AGENTS.md:57-58`、`README.md:62,81,132`、`apps/desktop/README.md:45,59` 统一写明浏览器模式的开发辅助定位
- [ ] 3.5.4 `docs/glossary.md` 新增两个词条：`产品运行环境（Product Runtime）` / `浏览器联调模式（Browser Dev Mode）`（写法见 design.md §8），并点出它们与 `原生面` / `业务通道` 的配套关系
- [ ] 3.5.5 `docs/glossary.md:94` 修正：删掉「IPC `library-revision`（桌面端）」这条**不存在的路径**，改为「事件推送 `onLibraryUpdated`（原生面）+ HTTP `GET /api/library-revision`（业务通道，两种环境同源）」
- [ ] 3.5.6 ADR-0038 `:38` 追加修订注记：浏览器联调可用是 HTTP-first 的**附带收益**而非决定性优势；正当理由是单一传输 / 消灭二选一 / 消灭第二实现（**正文不改**）
- [ ] 3.5.7 ADR-0039 增「环境定位」决策节，含两个被否决备选与否决理由（见 prd.md R12）
- [ ] 3.5.8 `grep -rn "浏览器模式\|纯浏览器\|dev:desktop:browser" AGENTS.md apps/desktop/AGENTS.md README.md apps/desktop/README.md docs/glossary.md .trellis/spec` 逐条复核：每一处都要能读出「这是开发辅助环境」，不得有任何一处暗示它是并列的产品目标

**Commit**：`docs: 明确 Electron 为产品运行环境、浏览器联调为开发辅助环境`

## 步骤 4 — ADR 状态注记（**只加不改正文**）

按 design.md §2 的统一格式，逐份追加带日期 + 来源编号的注记：

- [ ] 4.1 `0038`：三条（`:23` 失效引用 / 「后果」段的失效判断 / `:36` 封闭清单与 Anki 的矛盾）
- [ ] 4.2 `0037`：退出期回收 + 会话内归属 + 不持久化 pid + Ctrl+C 缺口
- [ ] 4.3 `0001`：Sudachi 已被 ADR-0008 的 Lindera 取代
- [ ] 4.4 `0002`：WASM 部分已退出，worker_threads 部分仍有效
- [ ] 4.5 `0007`：批量分词半数已于 0.8.0 移除，两阶段仍有效
- [ ] 4.6 `0011`：`:54` 的「F-02 仍未清偿」→ 已于 0.37.0 C1 清偿
- [ ] 4.7 `0008`：正文路径漂移（`docs/plan/` 不存在、`.mjs`→`.mts`）—— **只在注记里指明，正文不改**
- [ ] 4.8 **核验只加不改**：`git diff docs/adr/` 应**只有新增行**（`git diff --numstat` 的 deleted 列全为 0，ADR-0039 是新文件除外）

**Review gate**：4.8 若出现任何 deleted 行 → 立即 `git checkout -- docs/adr/` 重来。**这是本任务唯一的不可逆风险。**

**Commit**：`docs(adr): 为七份状态失效的 ADR 追加修订注记（正文按冻结纪律保留）`

## 步骤 5 — 新建 ADR-0039

- [ ] 5.1 按 design.md §3 的结构新建 `docs/adr/0039-architecture-closure.md`
- [ ] 5.2 内容取自 `closure-notes.md` §ADR-0039 素材，**必须覆盖 prd.md R9 的六个板块**
- [ ] 5.3 每个决策都要有：被否决的备选方案 + 否决理由（照 `0038` 的写法，如「**不选同进程直调**：…」）
- [ ] 5.4 §明确不做 必须列出 prd.md R9 第 6 条的六项
- [ ] 5.5 §后果 必须包含：被参数固化的召回分歧（待产品裁决）、TTS 归属的会话内限制、dev Ctrl+C 缺口、`fluent-ffmpeg` 的 gate 盲区、change-log 与 `package.json` 版本脱钩
- [ ] 5.6 在 root `AGENTS.md` §文档索引 与 §改动入口表补 ADR-0039 的入口（改 Anki / 召回 / TTS 生命周期时应先读它）
- [ ] 5.7 自查：一个完全没参与本次收口的人读完 ADR-0039，能否回答「为什么 core 有两个词性谓词」「为什么 Anki 的失败返回 200」「为什么不持久化引擎 pid」——**这三个问题是本 ADR 的存在理由**

**Commit**：`docs(adr): ADR-0039 架构收口 —— Anki 传输归属、召回单一实现与 TTS 引擎回收`

## 步骤 6 — change-log

- [ ] 6.1 新建 `change-log/0.38.0.md`（design.md §5）
- [ ] 6.2 内容按**实际落地情况**写，不按计划写：逐项核对四个子任务的 commit 与验收结果
- [ ] 6.3 明列已批准的行为改变例外：①浏览器模式 Anki 获得音频 ②hostname → `127.0.0.1` ③CLI romaji 归一化
      ⚠️ 若子任务 4 步骤 5.4 触发了中止判定，**删掉③**并说明原因
- [ ] 6.4 列出新增的三条门禁与 `pnpm check:search-recall` 入口
- [ ] 6.5 附债务清单（取 `closure-notes.md` §债务）
- [ ] 6.6 **确认 root `package.json` 的 `version` 仍是 `0.9.3`**（`git diff package.json` 为空）
- [ ] 6.7 `git diff --stat change-log/` 只显示新增 `0.38.0.md`，既有 70 个文件零改动

**Commit**：`docs(change-log): 0.38.0 架构收口`

## 步骤 7 — 机械核验（一次性脚本，用完即删）

- [ ] 7.1 写 `scripts/check-doc-references.mjs`（design.md §6）：扫全部**当前规范**文档（三份 AGENTS.md、各 README、`docs/glossary.md`、`CONTEXT.md`、`.trellis/spec/**`、`docs/adr/**`），断言 ①相对链接目标存在 ②文档里的 `pnpm <script>` 在对应 `package.json` 的 scripts 中存在
      ⚠️ 扫描范围**排除** `change-log/` / `docs/architecture-audit-*` / `.trellis/tasks/archive/`（冻结区里的失效引用是历史事实，不是缺陷）
- [ ] 7.2 跑一次，把报出的问题**逐条判定**：真缺陷 → 修；冻结区误报 → 调整排除规则；有意保留 → 记录理由
- [ ] 7.3 **删除** `scripts/check-doc-references.mjs`（一次性诊断，AGENTS.md：验证完成后无长期复用价值的应主动删除）
      ⚠️ 若判定它有长期价值，**不要在本次自动升级**为 `tests/` + 根 `package.json` 入口 —— 那是一个独立决定，记进 `closure-notes.md` §债务由用户裁量

**Commit**：并入步骤 2 或单独 `docs: 修正文档内失效的链接与命令引用`

## 步骤 8 — 最终检查

- [ ] 8.1 `pnpm typecheck && pnpm test && pnpm check:architecture && pnpm check:search-recall`
- [ ] 8.2 `pnpm --filter @okashi/desktop build`
- [ ] 8.3 `git diff --stat change-log/ docs/architecture-audit-2026-09-29.md .trellis/tasks/archive/ CONTEXT.md package.json` → **只有** `change-log/0.38.0.md` 的新增，其余全部为空
- [ ] 8.4 `git diff --numstat docs/adr/` → 除 `0039-*.md`（新文件）外，deleted 列全为 0
- [ ] 8.5 prd.md §Acceptance Criteria 逐条勾选
- [ ] 8.6 `grep -rn "arch-gate:allow-" apps packages` 零命中（全批次收网确认）
- [ ] 8.7 回到父任务，逐条核对 `../09-30-arch-closure/prd.md` §跨子任务验收标准

## 回滚点

| 情况 | 动作 |
| --- | --- |
| 任一步骤发现冻结区被改 | `git checkout -- <该路径>`，重做该步 |
| ADR 注记写成了正文修改 | `git checkout -- docs/adr/`，按 design.md §2 的格式重写 |
| ADR-0039 内容与实际落地不符 | 只改 ADR-0039（新文件，无历史包袱）；**不要**为了让 ADR 自洽去改代码 |
| 行号已因前四个子任务漂移 | 回到步骤 0.4 重新 grep 定位，不要按 prd.md 里的旧行号硬改 |
