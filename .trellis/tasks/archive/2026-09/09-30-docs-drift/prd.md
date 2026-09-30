# 文档与架构规则漂移清理

## Goal

把上一轮目录重构与架构收敛留下的**已证实为假**的当前规范陈述修正干净，并为本次收口产出 ADR-0039 与 change-log/0.38.0.md。

**核心纪律：只修当前规范，绝不重写历史。**

## 冻结边界（本任务的最高约束）

| 类别 | 处置 |
| --- | --- |
| `change-log/*`（70 个文件，0.1.0–0.37.1） | **冻结**。含 `0.3.0.md:22` 与 `0.9.0.md:32` 那对互相矛盾的记载 —— 矛盾本身要作为决策依据写进 ADR-0039，但**两个文件都不改** |
| `docs/architecture-audit-2026-09-29.md` | **冻结**（时点证据） |
| `.trellis/tasks/archive/**` | **冻结** |
| ADR **正文散文**（背景 / 决策 / 后果 的 Context-Decision 叙述） | **冻结**；只加**状态行**与**带日期的修订注记** |
| 三份 `AGENTS.md`、各 `README.md`、`docs/glossary.md`、`CONTEXT.md`、`.trellis/spec/**`、ADR 的状态/注记行 | **当前规范，可修** |

修订注记沿用仓库既有风格：`ADR-0018:73` 的 0.37.x 更新注记、`ADR-0025` / `ADR-0037` 的修订注记。

## Requirements

### R1 `AGENTS.md`（root）

- `:57` 「`test`：根级手工回归脚本」→ `tests`（根目录实为 `tests/`，无 `test/`）
- `:99` 「整理为正式测试放 `tests/` 或包内 `test/`」→ 包内 `tests/`（`packages/*/tests/` 已于 6ddba78 改名）
- 「⚠️ 已知未收敛：搜索召回的候选编排…`handleSearch` 是待收敛的第二实现（审计 A-03，两处已分叉）」整段 → 子任务 4 落地后**失效**，改写为「已收敛到 `@okashi/jp-nlp` 的 `buildSearchCandidates`；门禁 `pnpm check:search-recall` + `single-recall-orchestration`」
- §常用命令 补 `pnpm check:search-recall`
- §核心边界的「业务通道 HTTP-first」条 → 补媒体字节例外的完整清单（`audioUrl` / `mediaUrl` / `coverUrl` / `POST /api/tts/speak`），与 ADR-0038:35 对齐

### R2 `packages/AGENTS.md`

- `:7` 「`packages/*` 是核心能力层，必须保持 Node 可独立运行、**可 CLI 调用**、可单元测试」→ 去掉「可 CLI 调用」，与 root 对齐为「必须可在 Node 下直接导入与测试」。
  **事实支撑**：`lyric-parser` 没有任何 CLI 命令（只经 `indexer` 间接使用）；root `AGENTS.md` 现在写的是「`@okashi/cli` 只作开发/运维/CI 入口，**不是运行时依赖**」+「`packages/*` … 必须可在 Node 下直接导入与测试」。「可 CLI 调用」既不是当前根约束，对 `lyric-parser` 也是**事实错误**。
- §包职责 的 `jp-nlp` 条目 → 补「搜索召回候选编排（`buildSearchCandidates`）」这一新职责
- §验证重点 的搜索/召回回归词散文清单 → 改为**指向** `pnpm check:search-recall`（保留词表作为人类可读摘要，但权威来源改为门禁）

### R3 `README.md`（root）

- `:104,107-112` `pnpm convert:jmdict:db` → **全仓 0 命中，脚本不存在**（`resource/jmdict-eng-3.6.2.db` 已在仓库里）。删除该文档段，**不恢复脚本**（恢复脚本属于新功能，超出收口范围）
- `:33-45` monorepo 目录树 → 补 `packages/tts/`、`packages/dictionary/`、根 `tests/`；`jp-nlp` 的描述从「日语 NLP」改为多语言（ja/ko/zh/en，ADR-0008）
- `:128` 「schema 变更后**必须**执行 `pnpm dev:cli -- rebuild`，否则搜索不工作」→ 按 ADR-0030 语义软化：改列名/表名**不需要**重建（自愈迁移完成，收敛点是 desktop 的 `indexDb` 一处）；日常入口是桌面端「保存并重建」
- `:49-53` 快速开始 → 补 `pnpm fetch:dicts`（root AGENTS.md 已把它列为新环境前置）
- `:116-124` 环境变量表 → **不删**（变量仍作为 override 存在），改为说明「`data/settings.json` 是真源，env 是 override」（ADR-0038 决策 6；`packages/core/src/workspace-settings.ts:93-109`）

### R4 `docs/glossary.md`

- `:18` `scripts/fetch-lindera-dicts.mjs` → 实为 `.mts`
- `:60` 「桌面端在 rebuild/index 后 fire-and-forget 派生 `enrich-tokens` **子进程**」→ 改为 worker_thread 内直调 + `backfill → enrich` **串行链**。⚠️ 该条今天与**同文件** `:33` / `:117` 自相矛盾
- `:115` `.trellis/tasks/09-29-*` → `.trellis/tasks/archive/2026-09/09-29-*`
- **开头加一行两份词汇表的分工**：「领域术语见 `CONTEXT.md`；本表只收架构 / 实现术语」—— 这个分工从来没被写下来，是本次暴露的问题
- **新增 5 个词条**（Q30 = a）：`业务通道` / `原生面` / `索引族` / `第二真相` / `收口`。这五个词在 `AGENTS.md` 与 ADR-0038 里被反复当口头语使用却**从未定义**；glossary 今天只有相邻词条（`双数据通道` / `索引任务句柄` / `用例层`）
- ⚠️ **不加进 `CONTEXT.md`**：它是纯领域词汇表且明确「不含实现细节」，而「业务通道 = 进程内 HTTP」本质是实现决策

### R5 `packages/search/README.md`

- `:12` 「限制最多 16 个候选词」→ **假**。预算是 **32**，且住在**调用方**；`searchAny` 只做 trim+dedup（`packages/search/src/index.ts:109`）。收敛后预算定义在 `@okashi/jp-nlp`
- `:19` 「`lt.surface IN (...)`」→ **假**。SQL 只匹配 `base_form` / `reading`（`:149`）
- `:41-43` 「desktop 在上游负责：候选生成」→ 今天为真，子任务 4 落地后**变为假**；改为「候选编排由 `@okashi/jp-nlp` 的 `buildSearchCandidates` 单一实现，desktop 与 CLI 各自传入自己的 flag-set」

### R6 `.trellis/spec/frontend/state-management.md`

- `:96-100` 声称 `preload.ts` 暴露 `search` / `wordStats` / `resolveAudioPath` / `getLibraryRevision` / 「Anki 三个方法」→ **前四个本来就不存在**（ADR-0038:37 已把它们随迁移删除），**Anki 三个在子任务 2 之后也不存在**。改为实际面：`pick-*`（3 个）/ `window-*`（8 个 + 2 个事件订阅）/ `onLibraryUpdated` / `getAppInfo`
- `:99` 「renderer 的其余通信一律走 `http://localhost:3001/api/*`」→ 改为「一律经 `renderer/utils/apiClient.ts`（`127.0.0.1:3001`）」
- ⚠️ `:100` 自己写着「本节曾写成…与代码不符，已按实际通道更正」—— **已被更正过一次，仍然是错的**。修正时必须在这里留一句指向 `window.okashi` 白名单 gate（子任务 2 步骤 4 启用），说明「本清单现由 `pnpm check:architecture` 断言，不再靠散文维护」。这是散文式修正必然再漂移的实证

### R7 `apps/desktop/AGENTS.md`

- `:95` 与 `:100` 的 `[../change-log/*](../change-log/*)` → **坏链**。从 `apps/desktop/` 解析是 `apps/change-log/`（不存在），应为 `../../change-log/*`。（⚠️ 文档审计漏掉了这一条）
- §目录结构：`main/handlers/` 列表补 `ankiHandlers.ts`；`services/ankiService.ts` 的说明改为「下游是 HTTP handler（原 IPC handler 已删）」
- §验证重点「改传输 / handler / apiClient」条 → 补媒体字节例外清单（`audioUrl` / `mediaUrl` / `coverUrl` / `POST /api/tts/speak`）与 Anki；补「`window.okashi` 成员由 gate 断言」
- §验证重点 TTS 条 → 现有三条硬约束①②③之外**补第④条**：退出 / 切 `enginePath` 时回收**本进程启动的**引擎，用户自启的**绝不被杀**；判据是任务管理器 PID（不看 UI），且必须走**应用内退出**（dev 终端 Ctrl+C 是已记录的残留缺口）
- §验证重点 搜索条 → 指向 `pnpm check:search-recall`
- §本地约定「三方一致」条 → Anki 已从 IPC 面移到 HTTP 面，清单需相应更新

### R8 ADR 状态注记（**只加不改正文**）

| ADR | 注记内容 |
| --- | --- |
| `0038` | ① `:23` 引用的「`packages/*` 必须可 CLI 调用 —— 根 AGENTS 硬约束」**已不存在**于 root AGENTS.md，且对 `lyric-parser` 是事实错误 ② 「后果」段声称搜索重复「随 C1/C5/C3 一起消解」**未发生**，实际由 **ADR-0039** 收敛 ③ `:36` 的 IPC 保留清单是**封闭的**且不含 Anki，而 Anki 曾长期在 IPC 上承载业务 —— 由 ADR-0039 收敛（这是代码与 ADR 的真实矛盾，必须留痕） |
| `0037` | 补：退出期引擎回收（`before-quit` + 2s 硬上限）；「本进程 spawn」身份**只在会话内有效**，且**刻意不持久化 pid**（pid 复用会误杀无辜进程）；dev 终端 Ctrl+C 走 SIGINT 不触发 `before-quit`，是已知残留缺口 |
| `0001` | 状态注记：Sudachi 引擎已被 ADR-0008 的 Lindera 取代 |
| `0002` | 状态注记：WASM 分词部分已随 ADR-0008 退出；worker_threads 部分仍有效 |
| `0007` | 状态注记：批量分词半数已于 0.8.0 移除；两阶段摄取仍有效 |
| `0011` | `:54` 附录「F-02 **仍未清偿**」→ 注记：已于 **0.37.0 C1** 清偿（`docs/glossary.md:117` 已这么记载） |
| `0008` | 状态注记：正文 `:10` 引用的 `docs/plan/分词功能优化.md` 目录已不存在、`:27,59` 的 `scripts/fetch-dicts.mjs` / `fetch-lindera-dicts.mjs` 实为 `.mts`。**正文不改**，只在注记里指明路径已漂移 |

⚠️ **不做**全量 38 份 ADR 状态梳理（Q32 = a）。只处理上表这 7 份**已证实失效**的。

### R9 新建 ADR-0039

标题方向：「架构收口 —— Anki 传输归属、召回单一实现与 TTS 引擎回收」。
沿用 `0038` 的格式（`- 状态：**已接受（日期）**` + `- 相关：…` + `## 背景` / `## 决策` / `### N. …` / `## 明确不做` / `## 后果`）。

素材来源是 `../09-30-arch-closure/closure-notes.md` §ADR-0039 素材（子任务 1–4 各自追加）。**必须覆盖**：

1. **Anki**：为什么从 IPC 迁到 HTTP（ADR-0038:36 的保留清单封闭且不含 Anki ⇒ 代码与 ADR 矛盾）；为什么 `pick-library-directory` 留下（原生系统对话框 = 决策 3 的原生面）；为什么领域失败返回 **200 + `{status:'error'}`** 而不是 4xx；为什么删掉 170 行浏览器模式第二实现而不是移植；为什么不补 legacy `okashi.db` fallback（含 `data/` 实测）；`fluent-ffmpeg` 是**已批准的 main 侧子进程**且是 `no-child-process` gate 的已知盲区；为什么 Anki 只做 handler 形状测试而不做端到端测试
2. **召回**：为什么落 `@okashi/jp-nlp` 而不是 `packages/search`（引 ADR-0017:30 原文理由）；为什么用**参数固化分歧**而不是裁决它（引 `0.3.0.md:22` 与 `0.9.0.md:32` 的矛盾）；`expandVerbForms` / 整词优先 的分歧是**待决产品问题**；为什么 core 有**两个**词性谓词，以及**合并它们会静默改变召回**的警告；jp-nlp → core 新增依赖边的理由；整词优先早退**刻意不带 `primaryTerm`**，不要顺手"修"；golden 逐位比对作为「零行为改变」证明的方法论；`single-recall-orchestration` gate 是**启发式**的局限
3. **TTS**：spawn 身份**只在会话内有效** + 方案对比表（为什么不持久化 pid / 不按 exe 路径杀 / 不按端口反推）；`before-quit` + 2s 硬上限而不是把同步 `shutdown()` 改异步的理由；「先换后停」而不是「先停后换」；Ctrl+C 残留缺口；为什么 `ttsService` 的 runtime 替换不做单测而靠实机清单
4. **门禁**：三条新 gate 的判据与局限；为什么**不用** `arch-gate:allow-*` 豁免来暂时放行
5. **版本**：change-log 版本序列（0.38.0）与 root `package.json`（0.9.3）**早已脱钩**，以 change-log 为准 —— 否则 AGENTS.md 的版本规则会一直被误读
6. **明确不做**：Anki 设置搬进 `data/settings.json`；修 UniDic 标点泄漏；裁决動詞変形分歧；CLI 的引擎回收；端口占用竞态；全量 ADR 状态梳理
7. **环境定位**（R11）：Electron = 唯一产品运行环境 / 浏览器联调 = 开发辅助环境，含两个被否决备选；并明确「既有廉价降级守卫刻意保留」以免被后人误删

### R10 `change-log/0.38.0.md`

一个文件，代码 + 文档合并（Q33 = a）。必须含：
- 五项收口各自的实际改动摘要（**按落地情况写，不按计划写**）
- **三处已批准的行为改变例外**：①浏览器模式 Anki 获得音频切片 ②hostname `localhost` → `127.0.0.1` ③CLI 获得 romaji 归一化（若子任务 4 步骤 5.4 触发中止，则删掉③并说明）
- 新增的三条门禁与 `pnpm check:search-recall` 入口
- 债务清单（取 `closure-notes.md` §债务）
- ⚠️ **不碰 root `package.json`**（0.9.3 与 change-log 已脱钩，"顺手同步"可能踩到打包/发布脚本对版本的假设）

### R11 环境定位策略的文档落地（2026-09-30 用户新增，Q36）

**新策略**：Electron 桌面壳 = **唯一的产品运行环境**；`pnpm dev:desktop:browser` = **开发辅助环境**，不是产品运行目标。三条推论：①不为浏览器模式新增产品能力、不为它保留第二实现 ②浏览器模式的功能完整性不作验收标准 ③它作为开发工具仍必须能加载且控制台无 error。既有的廉价降级守卫**保留不动**。

这条策略今天**没有任何文档记载**，而 `ADR-0038:38` 还把它当成 HTTP-first 的「决定性优势」来论证。落地清单：

- **root `AGENTS.md`**：§核心边界 增一条环境定位（Electron = 产品运行环境 / browser = 开发辅助环境 + 上述三条推论）；`:69` 的 `pnpm dev:desktop:browser # 无 preload 的浏览器模式` 注释补明「**开发辅助，非产品运行目标**」
- **`apps/desktop/AGENTS.md:67`**：「`dev:desktop:browser`（无 preload）下**业务页可用且控制台 0 error**」→ 改写为「**开发辅助环境的最低可用性检查**：页面能加载、控制台无 error；**不逐功能验收**，不为浏览器模式维护第二路径」。⚠️ 这条今天是**逐功能产品验收**的口径，正是它导致 Anki 那 170 行第二实现被长期保留
- **`apps/desktop/AGENTS.md:57-58`** 与 **`README.md:62,81`** 与 **`apps/desktop/README.md:45,59`**：把「纯浏览器联调」的定位统一写明为开发辅助环境
- **`README.md:132`**「Electron 模式与浏览器模式共用同一份产物」→ 事实陈述无误，但需补一句「浏览器模式是开发辅助环境」以免被读成两个并列的产品目标
- **`docs/glossary.md`**：新增两个词条 `产品运行环境（Product Runtime）` 与 `浏览器联调模式（Browser Dev Mode）`（写法见 design.md §8）
- **`docs/glossary.md:94`** ⚠️ 本任务新发现的失效陈述：「曲库版本探测：IPC `library-revision`（桌面端）**或** HTTP `GET /api/library-revision`（浏览器模式）」—— **IPC 那条路已不存在**（preload 只有 `onLibraryUpdated` 事件推送，`libraryRevision()` 早在 `apiClient.ts:88`），而且它把「HTTP = 浏览器模式专用」这个**已被 ADR-0038 决策 3 否定的二分**又写了一遍。改为：事件推送 `onLibraryUpdated`（原生面）+ HTTP `GET /api/library-revision`（业务通道，两种环境同源）
- **ADR-0038 `:38` 修订注记**：正文说「`dev:desktop:browser`（无 Electron 的纯浏览器联调）因此继续成立——这是 HTTP-first 相对 IPC-first 的**决定性优势**」。按 Q36，浏览器模式不是产品目标，所以它**不能作为 HTTP-first 的主要理由**。注记需说明：HTTP-first 的正当理由是「单一传输、消灭 IPC-or-HTTP 二选一、消灭第二实现」，浏览器联调可用只是**附带收益**。**正文不改。**
- **ADR-0039 新增一节决策**「环境定位」，含被否决的备选：①把浏览器模式当第二产品目标（否决：会导致为它维护第二实现，`useAnki.ts:37-210` 就是后果）②完全移除浏览器模式（否决：它作为开发辅助仍有价值——改 renderer 时不必起 Electron，且 `vite.config.ts` 复用 renderer 段的成本极低）



### R12 消费 `closure-notes.md`

- 逐条执行 §文档失效点（子任务 1–4 追加的），**再自己全量扫一遍**（清单可能不全）
- §ADR-0039 素材 → 写进 ADR-0039
- §债务 → 写进 change-log 与最终报告

## 非目标

- **不改任何冻结文件**（见上方边界表）。
- 不做全量 38 份 ADR 状态梳理（Q32 = a）。
- 不恢复 `pnpm convert:jmdict:db` 脚本（删文档，不造功能）。
- 不同步 root `package.json` 版本号。
- 不重写 `docs/glossary.md` / `CONTEXT.md` 的既有词条（只加新词条、只修已证实为假的条目）。
- 不给 ADR 正文里的失效路径引用做正文修改（只加状态注记）。

## Acceptance Criteria

- [ ] `grep -rn "\btest/" AGENTS.md packages/AGENTS.md apps/desktop/AGENTS.md` 无指向已改名目录的残留
- [ ] `grep -rn "可 CLI 调用" packages/AGENTS.md docs/adr/0038-architecture-convergence.md` —— `packages/AGENTS.md` 零命中；ADR-0038 正文仍在（冻结）但**有注记更正**
- [ ] `grep -rn "convert:jmdict" README.md package.json` 零命中
- [ ] `grep -rn "\.\./change-log" apps/desktop/AGENTS.md` 零命中（已改为 `../../change-log`），且链接可解析
- [ ] `packages/search/README.md` 不再出现「16 个候选」与 `lt.surface IN`
- [ ] `docs/glossary.md` 不再说 enrich-tokens 派生「子进程」，且与同文件 `:33`/`:117` 不再自相矛盾；开头有两份词汇表分工说明；含 5 个新词条
- [ ] `.trellis/spec/frontend/state-management.md:96-100` 列出的 `window.okashi` 成员与 `preload.ts` **逐一对应**（用 grep 交叉核验），并指向 gate
- [ ] `docs/adr/0039-*.md` 存在，覆盖 R9 的六个板块，格式与 0038 一致
- [ ] ADR-0037 / 0038 / 0001 / 0002 / 0007 / 0011 / 0008 各有**带日期的注记**，且 `git diff` 显示**正文散文未被修改**（只有新增行）
- [ ] `change-log/0.38.0.md` 存在，含三处（或两处）行为改变例外与债务清单
- [ ] `git diff --stat change-log/` 只显示**新增** `0.38.0.md`，既有 70 个文件**零改动**
- [ ] `git diff --stat docs/architecture-audit-2026-09-29.md .trellis/tasks/archive/` 为空
- [ ] root `package.json` 的 `version` **仍是 `0.9.3`**
- [ ] `pnpm typecheck && pnpm test && pnpm check:architecture && pnpm check:search-recall` 全绿
- [ ] `pnpm --filter @okashi/desktop build` 成功
- [ ] 所有文档内的相对链接可达（逐个点开或脚本核验）
- [ ] 文档中出现的每条 `pnpm ...` 命令都能在对应 `package.json` 的 scripts 里找到
- [ ] **环境定位（R11）**：`grep -rn "浏览器模式\|纯浏览器\|dev:desktop:browser" AGENTS.md apps/desktop/AGENTS.md README.md apps/desktop/README.md docs/glossary.md .trellis/spec` 的每一处命中都能读出「开发辅助环境、非产品运行目标」，无任何一处暗示它是并列的产品目标
- [ ] `docs/glossary.md` 含 `产品运行环境` 与 `浏览器联调模式` 两个新词条；`:94` 不再声称存在「IPC `library-revision`（桌面端）」这条路
- [ ] `apps/desktop/AGENTS.md:67` 已从「业务页可用且控制台 0 error」的逐功能产品验收口径改为开发辅助环境的最低可用性检查
- [ ] ADR-0038 `:38` 有修订注记说明「浏览器联调可用是附带收益而非 HTTP-first 的决定性优势」，且**正文未被修改**

## Notes

- 决策依据见父任务 `../09-30-arch-closure/prd.md` §已决决策（Q3/Q30/Q31/Q32/Q33/Q34/Q35）。
- **本子任务必须最后执行**（Q35 = a）：子任务 1/2 会改变 `window.okashi` 面，子任务 4 会让 `packages/search/README.md:41-43` 失效。先改文档会被后面的代码改动再改一次。
- 本子任务是纯文档任务，**不改任何源码**。若发现必须改源码才能自洽，停下来把它记进 `closure-notes.md` §债务并回报，不要顺手改。
