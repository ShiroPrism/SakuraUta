# 执行计划 — 搜索召回单一实现

**顺序声明**：本子任务是收口批次的第 4 项，与其它子任务**无耦合**，可独立执行。第 5 项（`09-30-docs-drift`）必须在本子任务之后执行。

**本任务最重要的纪律**：**先有 golden，再动编排**（design.md §1）。步骤顺序不可调换、不可合并。任何一步 golden 意外变化都必须停下来查因，**不得修改 golden 来「通过」**。

⚠️ 改 `packages/*` 源码后要在桌面端做运行时验证：**先 `pnpm build`**（包间解析走 `dist`，否则验的是旧行为）。

---

## 步骤 0 — 消歧与基线

- [ ] 0.1 `git status` 干净；`pnpm typecheck && pnpm test && pnpm check:architecture && pnpm --filter @okashi/desktop build` 记录基线全绿
- [ ] 0.2 确认 `pnpm fetch:dicts` 已执行（词典在位）；否则门禁与 golden 都无法产生
- [x] 0.3 **逐行读** `searchEngine.ts:139-199`，把 design.md §3 的消歧点 1、2 与 §4 的双路推导**用实际代码确认** —— **已完成（2026-09-30）**，结论写回 design.md **§3bis**（定稿层序 + 消歧点答案表 + 两个草案漏掉的细节）
- [x] 0.4 **逐行读** `cli.ts:209-250`，确认消歧点 3、4 —— **已完成**，见 design.md §3bis
- [x] 0.5 确认 desktop 整词优先早退路径（`:158-172`）**是否也 slice 到 32**、是否真的不带 `primaryTerm` —— **已完成**：`searchAny?.(expandedWholeWordCandidates)` 只传一个参数（**确实不带 primaryTerm**），且**不做 slice**；返回的 `query.candidates` 也是未截断那份。详见 design.md §6
- [ ] 0.6 记录 CLI 当前输出基线：`pnpm dev:cli -- search 食べる`、`search 可愛い`、`search 押し寄せる` 的**完整 stdout**，存进本任务目录（步骤 5 之后要逐字比对非 romaji 部分）

**Review gate**：~~0.3–0.5 没做完就不要写 builder~~ **0.3–0.5 已完成**，builder 可直接照 design.md §3bis 实现。0.6 仍需在步骤 1 之前做完。
⚠️ 步骤 2 的 golden 词表**必须包含一个能触发整词优先早退的多動詞查询**（判据见 design.md §6），否则 `isRecallContentPos` 搬迁对早退判定的影响无从验证。

## 步骤 1 — 纯提取（零行为改变）

- [ ] 1.1 把 `searchEngine.ts:139-199` 的内联编排抽成本地纯函数 `buildDesktopCandidates(...)`，**逐行搬运，不改任何顺序或条件**
- [ ] 1.2 把 `cli.ts:209-250` 的内联编排抽成本地纯函数 `buildCliCandidates(...)`，同样逐行搬运
- [ ] 1.3 整词优先早退路径（`searchEngine.ts:158-172`）**保持在 `executeSearch` 里**，只把它的候选构造改为调 `buildDesktopCandidates` 的一个「仅 L1」形态
- [ ] 1.4 `pnpm typecheck && pnpm test` 全绿
- [ ] 1.5 `pnpm build` 后重跑步骤 0.6 的三条 CLI 命令，stdout 与基线**逐字一致**

**Commit**：`refactor(search): 提取 desktop / CLI 的候选编排为本地纯函数（零行为改变）`

## 步骤 2 — golden 捕获

- [ ] 2.1 写**临时**脚本 `scripts/dump-search-candidates.mjs`（AGENTS.md 允许一次性诊断脚本进 `scripts/`，用完即删）：import 步骤 1 的两个本地函数，对 13 个门禁词 × 两套实现 dump 候选数组
- [ ] 2.2 输出到 `tests/fixtures/search-recall-golden.json`，结构形如 `{ "<词>": { "desktop": [...], "cli": [...] } }`
- [ ] 2.3 人工抽查 golden：`押し寄せる` 的 cli 数组应**明显长于** desktop（含動詞変形）；`かわいい` 两边应一致；`铁` / `鐵` 两边都应含 `鉄`
- [ ] 2.4 **删除**临时脚本 `scripts/dump-search-candidates.mjs`
- [ ] 2.5 提交 golden

**Commit**：`test(search): 捕获召回候选 golden（13 词 × desktop/CLI 两套编排）`

## 步骤 3 — 共享 builder + 委派 + 永久门禁

- [ ] 3.1 `packages/jp-nlp/package.json` 加 `"@okashi/core": "workspace:*"`（R5 采纳方案）；若构建/打包出问题则退到备选（注入谓词），并把原因记进 `closure-notes.md`
- [ ] 3.2 `packages/core/src/pos-taxonomy.ts` 旁新增 `isRecallContentPos`，**原样搬** `searchEngine.ts:67-74` 的排除式规则（`助詞/助動詞/記号`），改名 + 写清「这是**召回**口径，与 ADR-0017 的词频统计口径 `isContentPos` 是两条不同规则」
- [ ] 3.3 `packages/core/tests/` 新增 `isRecallContentPos` 的环境无关用例（含 `unknown` / `接続詞` / `感動詞` 放行、`助詞` / `助動詞` / `記号` 排除；**并显式记录 `補助記号` / `空白` / `symbol` 当前不被排除**——这是已知债务 Q27，用测试把它钉成「有意为之」而不是「没人发现」）
- [ ] 3.4 在 `packages/jp-nlp` 新建共享模块，实现 `buildSearchCandidates(input, options)`，层序按**步骤 0.3/0.4 修正后**的 design.md §3
- [ ] 3.5 `SEARCH_CANDIDATE_BUDGET = 32` 移到该模块，删除 `searchEngine.ts:38` 与 `cli.ts:31` 两份字面量
- [ ] 3.6 `buildDesktopCandidates` / `buildCliCandidates` 改为**委派** builder + 各自 flag-set（按 prd.md R2 的表）
- [ ] 3.7 新建 `tests/check-search-recall.mjs`：直接调 `buildSearchCandidates`（两套 flag-set，**不依赖本地函数是否存在** —— design.md §10 的回滚陷阱），与 golden 逐位比对；词典缺失时失败并打印 `请先执行 pnpm fetch:dicts`
- [ ] 3.8 根 `package.json` 加 `"check:search-recall": "node tests/check-search-recall.mjs"`
- [ ] 3.9 **`pnpm check:search-recall` 必须绿，且 golden JSON 零改动**
- [ ] 3.10 `pnpm typecheck && pnpm test && pnpm build`
- [ ] 3.11 重跑步骤 0.6 的三条 CLI 命令，stdout 与基线**逐字一致**

**Review gate（本任务最硬的一道）**：3.9 若 golden 变了，**不许改 golden**。逐位 diff 找出第一个不同下标，回到步骤 0.3/0.4 的消歧结论核对层序，修 builder 直到 golden 复原。

**Commit**：`refactor(jp-nlp)!: 召回候选编排收敛为单一实现 buildSearchCandidates`

## 步骤 4 — 删本地函数 + 收口调用方

- [ ] 4.1 删除 `buildDesktopCandidates` / `buildCliCandidates`，`executeSearch`（`searchEngine.ts:114`）与 `handleSearch`（`cli.ts:183`）直接调 `buildSearchCandidates`
- [ ] 4.2 desktop 侧改为 import core 的 `isRecallContentPos`，删除 `searchEngine.ts:67-74` 的本地拷贝
- [ ] 4.3 确认整词优先早退仍在 `executeSearch` 内、仍**不带 `primaryTerm`**（design.md §6 的警告）
- [ ] 4.4 `pnpm check:search-recall` 绿（门禁不依赖本地函数，应无改动）
- [ ] 4.5 `pnpm typecheck && pnpm test && pnpm build && pnpm --filter @okashi/desktop build`
- [ ] 4.6 重跑步骤 0.6 三条 CLI 命令，逐字一致

**Commit**：`refactor(search): desktop / CLI 直接调用共享召回编排，删除本地拷贝`

## 步骤 5 — CLI romaji 修复（**独立 commit，含中止判定**）

- [ ] 5.1 先**只加探针词**：把 `kawaii` / `damasu` / `itai` 加进 `check-search-recall.mjs` 的词表，用 CLI **当前** flag-set（`normalizeRomaji: false`）捕获 golden，确认 CLI 侧候选只有字面 romaji（即 bug 现状被 golden 钉住）
- [ ] 5.2 把 CLI 传入 builder 的 `normalizeRomaji` 改为 `true`
- [ ] 5.3 重跑门禁，**只有三个 romaji 探针的 cli 条目变化**；用新值更新 golden
- [ ] 5.4 **中止判定（design.md §8）**：`git diff tests/fixtures/search-recall-golden.json` 中既有 13 个词的两套 flag-set 必须**全部无变化**。
      - 若无变化 → 继续
      - **若有变化 → 立即 revert 5.2**，把「CLI 打开 romaji 归一化会溢出到非 romaji 输入」写进 `closure-notes.md` §债务，本子任务只交付 R1–R5，R6 退回债务。**不得强行推进。**
- [ ] 5.5 实机：`pnpm dev:cli -- search kawaii` 从 `No result` 变为有结果，且与 desktop 搜索 `kawaii` 的命中一致
- [ ] 5.6 重跑步骤 0.6 三条非 romaji CLI 命令，stdout 与基线**逐字一致**

**Commit**：`fix(cli): 搜索输入做 romaji→假名归一化，与桌面端一致`

## 步骤 6 — 架构门禁

- [ ] 6.1 `tests/check-architecture.mjs` 新增 `single-recall-orchestration` gate（配置见 design.md §7），scope 首次纳入 `packages/cli/src`
- [ ] 6.2 `pnpm check:architecture` 全绿
- [ ] 6.3 **验证 gate 真的会红**：临时在 `searchEngine.ts` 里加一行 `expandKanjiVariants(`，确认 gate 报错，然后删掉。（不验证会红的门禁等于没有门禁）
- [ ] 6.4 `grep -rn "arch-gate:allow-" apps/desktop/src packages/cli/src packages/jp-nlp/src packages/core/src` 零命中

**Commit**：`test(arch): 召回编排单一实现门禁（首次覆盖 packages/cli）`

## 步骤 7 — 实机回归

- [ ] 7.1 **desktop**：`可愛い` / `かわいい` / `痛い` / `押し寄せる` / `仕込む` / `騙す` / `だます` 逐个搜索，结果与收口前一致
- [ ] 7.2 **desktop 跨语言汉字**：`梦 → 夢`、`铁` / `鐵 → 鉄`、`愛` / `風`；并确认日语汉字查询的 token 展示为**日语**词性/读音（ADR-0009）
- [ ] 7.3 **desktop 多動詞查询**：构造一个触发整词优先早退的查询（无空白 + ≥2 个 content token + 全 `動詞*`），确认早退路径的排序与收口前一致（这条路径不带 `primaryTerm`，排序键不同）
- [ ] 7.4 **超 32 候选**：构造一个长查询使候选超过 32，确认存活者与收口前一致（这是 `slice` 顺序敏感性的实机验证）
- [ ] 7.5 **CLI**：`pnpm dev:cli -- search <非 romaji 词>` 输出格式、`<matched surfaces>` 标注、`[video]` 徽标、`No result for:` 文案、`exitCode` 全部未变
- [ ] 7.6 搜索失败仍抛 `SearchQueryError` → desktop HTTP 500（`queryHandlers.ts:76-80`）、CLI stderr + `exitCode=1`（`cli.ts:252-256`）；**零命中仍是正常空结果**（`packages/AGENTS.md` 的错误模型底线）；跑 `packages/search/tests/error-model.test.ts`

## 步骤 8 — 文档失效点与 ADR 素材登记

- [ ] 8.1 追加到 `../09-30-arch-closure/closure-notes.md` §文档失效点：
      - `packages/search/README.md:12`（16 个候选 → 实为 32 且住在调用方）、`:19`（`lt.surface IN` → SQL 不匹配 surface）、`:41-43`（「desktop 在上游负责候选生成」→ 已收敛到 jp-nlp）
      - root `AGENTS.md`「⚠️ 已知未收敛：搜索召回…两处已分叉」整段 → 已收敛，删除或改写为指向 `pnpm check:search-recall`
      - `packages/AGENTS.md` 与 `apps/desktop/AGENTS.md` 的回归词散文清单 → 改为指向 `pnpm check:search-recall`（保留词表作人类可读摘要）
      - `packages/AGENTS.md` §包职责 的 `jp-nlp` 条目 → 需补「搜索召回候选编排」这一新职责
      - root `AGENTS.md` §常用命令 → 补 `pnpm check:search-recall`
- [ ] 8.2 追加到 §ADR-0039 素材：
      - 为什么落 `@okashi/jp-nlp` 而不是 `packages/search`（ADR-0017:30 的原文理由）
      - 为什么用**参数固化分歧**而不是裁决它（`change-log/0.3.0.md:22` 与 `0.9.0.md:32` 互相矛盾 ⇒ 该决策从未被干净做过）
      - 为什么 core 有**两个**词性谓词（`isContentPos` = 词频统计口径 / `isRecallContentPos` = 召回口径），以及**合并它们会静默改变召回**的警告
      - jp-nlp → core 新增依赖边的理由（或退到备选方案的原因）
      - golden 逐位比对作为「零行为改变」证明的方法论
      - `single-recall-orchestration` gate 是**启发式**的，只能防编排重写、不能证明语义唯一
      - 整词优先早退**刻意不带 `primaryTerm`**，不要顺手"修"
- [ ] 8.3 追加到 §债务：
      - UniDic 标点泄漏（Q27）—— 并说明已由 core 测试**钉成有意为之**
      - `expandVerbForms` / 整词优先 的 desktop ↔ CLI 分歧待产品裁决
      - 若步骤 5.4 触发中止：CLI romaji 归一化会溢出到非 romaji 输入

## 步骤 9 — 最终检查

- [ ] 9.1 `pnpm typecheck && pnpm test && pnpm check:architecture && pnpm check:search-recall`
- [ ] 9.2 `pnpm --filter @okashi/desktop build`
- [ ] 9.3 `git diff --stat packages/search/src` → **空**（`packages/search` 源码零改动）
- [ ] 9.4 `grep -rn "SEARCH_CANDIDATE_BUDGET\|= 32" apps/desktop/src/main/services/searchEngine.ts packages/cli/src/cli.ts` → 无预算字面量残留
- [ ] 9.5 `grep -rn "isContentTokenPos" apps/desktop/src` → 零命中
- [ ] 9.6 prd.md §Acceptance Criteria 逐条勾选

## 回滚点

见 design.md §10。⚠️ 唯一陷阱：门禁脚本从步骤 3 起就**直接调 builder**、不依赖本地函数，所以步骤 4 可独立 revert。若发现门禁被写成依赖本地函数，先修门禁再继续。
