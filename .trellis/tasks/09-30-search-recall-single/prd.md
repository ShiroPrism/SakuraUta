# 搜索召回单一实现（desktop / CLI 去重）

## Goal

消除「搜索召回规则有两份实现」这一长期架构债（审计 A-03 / AGENTS.md「⚠️ 已知未收敛」）。共用真正属于召回领域的候选编排；CLI 保留自己的输出格式与命令编排，Desktop 保留自己的 API response / grouping。**除已批准的 CLI romaji 修复外，零行为改变。**

## 背景（2026-09-30 代码级审计事实）

### 变体原语**早已共享**，重复的只有编排

两边都从 `@okashi/jp-nlp` import：`expandKanaVariants` / `expandReadingCandidates`（`reading-variants.ts`）、`expandKanjiVariants`（`kanji-variants.ts:119`，depth-2 闭合、上限 12）、`expandJapaneseVerbForms`（`index.ts:115-373`）、`normalizeJapaneseInput`（`normalize.ts:28-47`）、`containsHan` / `containsHangul` / `isLikelyJapaneseText`（`language.ts`）、`analyzeForSearch`（`lindera-analyzer.ts:352-363`）。
**`packages/search` 里零候选生成逻辑**：`src/index.ts`（471 行）只接收已构造好的 `terms[]`，trim+dedup（`:109`），匹配 `base_form IN (…) OR reading IN (…)`（`:149`），排序（`:241-288`）。

### 已证实的分歧

| 维度 | desktop（`searchEngine.ts`） | CLI（`cli.ts handleSearch`） |
| --- | --- | --- |
| romaji→kana 归一化 | **有** `:64` | **无**（import 都没有，`:5-17`）→ `dev:cli -- search kawaii` 返回 `No result` |
| Hangul 守卫 | **有** `:56-63`（绕过 wanakana） | **无** |
| 動詞変形扩展 | **无** | **有** `:213-217,225-229` |
| 整词优先早退 | **有** `:76-87,158-172`，且早退时**不带 `primaryTerm`**（换了排序键） | **无** |
| token 词性过滤 | content-only `:176`，用**本地** `isContentTokenPos:67-74` | **完全不过滤** `:222` |
| `token.surface` 当候选 | **不用**（`:178-181` 只用 base） | **用** `:224`（而 SQL 根本不匹配 surface，`search/src/index.ts:149` —— 纯占预算） |
| reading 候选范围 | 仅 content tokens `:186` | **全部** tokens（含助詞）`:231` |
| 预算常量 | `SEARCH_CANDIDATE_BUDGET = 32` `:38` | `32` `:31`（**同一字面量抄两份**） |
| 分层顺序 | 整词 → base → reading → kanji（`:199` 处 slice） | 词 → kana → verbform → base/surface/verbform/reading → kanji（`:250` 处 slice） |
| 双路分析源 | `[analyzed, routed]`，`analyzed = jaPath?.length ? jaPath : routed`（`:127-131`） | `[jaPath, routed]`（`:195,221`） |

⚠️ 最后一条经推导**不构成可观察分歧**：jaPath 为空时 desktop 是 `[routed, routed]`，dedup 后与 CLI 的 `[空, routed]` 插入序相同；jaPath 非空时两边都是 `[jaPath, routed]`。实现时仍需逐行复核确认。

⚠️ **分层顺序是可观察的**：两边都在最后 `slice(0,32)`，所以顺序决定了超过 32 个候选时**谁存活**。任何共享 builder 必须**逐位复现**各自当前的插入序，否则就是行为改变。

### 词性规则的第三份真相

`searchEngine.ts:67-74` 的 `isContentTokenPos` 是**排除式**（`助詞/助動詞/記号`），而 core 的 `isContentPos`（`packages/core/src/pos-taxonomy.ts:44,75`）是**包含式**。两者结果不同：desktop 的会放行 `unknown`/`接続詞`/`感動詞`，同时**漏掉 `補助記号`/`空白`/`symbol`**（core 的 `isSymbolPos`，`lyric-text.ts:35-45` 覆盖了这些）→ 换 UniDic 时标点会漏进候选。CLI 侧**完全没有词性规则**。

### 回归词的实际分歧

`可愛い` / `かわいい` / `痛い` / `梦→夢` / `铁・鐵→鉄` / `愛・風` 两边**一致**。
`押し寄せる` / `仕込む` / `騙す` / `だます` 两边**不一致**（CLI 是超集，因为動詞変形）。

### 测试与门禁现状

- **两边的编排都零测试覆盖**：`packages/search/tests/*` 全部喂**预构造的候选数组**给 `searchAny`；`packages/jp-nlp/tests/*` 钉的是**原语**；`packages/core/tests/pos-taxonomy.test.ts` 钉的是 core 的规则（不是 desktop 那份拷贝）。`apps/desktop/tests/`（4 个）与根 `tests/`（7 个 check-*）都不触及候选生成。**重构任一编排，CI 完全看不见。**
- `tests/check-architecture.mjs:45-81` 有 4 条 gate，scope **全部限于 `apps/desktop/src/**`，`packages/cli` 从来没被扫过**；无 `arch-gate:allow-*` 活豁免（`:255,:272` 只是夹具字符串）。机制完全数据驱动（`{id,title,scopes[],patterns[],allowlist[]}`，per-file 豁免需写理由，注释行跳过 `:85-88`），扩展成本极低。
- 根 `package.json` **没有任何搜索门禁**；冒烟入口是 `pnpm dev:cli -- search <词>`（`:18`）。

### ADR 约束

- **ADR-0009** 要求：(a) 双路 `analyzeForSearch` 并集 (b) kanji 变体闭合「接入 CLI/桌面候选构造」(c) 预算 16→32 且分层「原文与双路 base 优先，变体填充剩余名额」。**两边在 (a)(b)(c) 上都合规**，分歧在各层的**内容**。
- **ADR-0017:30 明确拒绝**把 `@okashi/jp-nlp` 拉进查询层（理由：会把 Lindera native 绑定拖进查询层与它的单测）。`packages/search/package.json` deps 至今只有 `@okashi/core` + `better-sqlite3`。
- **`packages/jp-nlp` 今天不依赖 `@okashi/core`**（deps 仅 `lindera-nodejs@5.0.1` + `wanakana@^5.3.1`）；`packages/core` **零依赖**。
- `change-log/0.3.0.md:22` 记载 desktop **刻意移除**動詞変形；`change-log/0.9.0.md:32` 却把分层预算描述为**含**動詞変形。**两份历史 change-log 自相矛盾** —— 说明该决策从未被干净地做过。

## Requirements

### R1 共享 builder 落 `@okashi/jp-nlp`（Q24 = a）

新增纯函数（无 IO、无 DB、无 Electron）：

```
buildSearchCandidates(input, options): string[]
```

- **不放 `packages/search`**：会违反 ADR-0017:30（把 Lindera native 绑定拖进查询层单测），要做就得先修订那条 ADR。
- **不新建 package**：AGENTS.md 明令禁止无 ADR 依据的新 package。
- jp-nlp 本来就拥有全部原语与 `analyzeForSearch`，编排放在原语旁边是最自然的内聚。

### R2 参数化保留分歧（Q25 = d，本任务的核心决策）

`options` 至少覆盖：`normalizeRomaji` / `hangulGuard` / `expandVerbForms` / `posFilter` / `includeSurface` / `wordLayerOnly`。desktop 与 CLI **各传自己当前的组合**：

| flag | desktop | CLI |
| --- | --- | --- |
| `normalizeRomaji` | `true` | `false` →（R6 修复后）`true` |
| `hangulGuard` | `true` | `false` |
| `expandVerbForms` | `false` | `true` |
| `posFilter` | `'content'` | `'none'` |
| `includeSurface` | `false` | `true` |
| `wordLayerOnly` | 仅整词优先早退路径用 `true` | 不用 |

- **不裁决** `expandVerbForms` / 整词优先 的谁对谁错（父 PRD §债务）。理由：`0.3.0.md:22` 与 `0.9.0.md:32` 互相矛盾，裁决需要产品判断，不该搭收口的车。
- 分歧以**配置**形式固化后，必须在 ADR-0039 里显式记录「这是已知的、被参数固化的分歧，不是待清理的重复」。
- 整词优先早退（`searchEngine.ts:76-87,158-172`）是**调用方的控制流**，不进 builder；builder 只需能通过 `wordLayerOnly` 返回 L1 子集。⚠️ 早退路径是否也 slice 到 32，实现前必须逐行确认。

### R3 逐位复现插入序

builder 的规范层序必须**逐位**复现两边当前的候选数组（含 dedup 后的首次出现位置），因为 `slice(0,32)` 让顺序可观察。
实现前必须逐行读 `searchEngine.ts:139-199` 与 `cli.ts:209-250`，确认以下**审计未消歧**的细节：
- desktop L1 是「三种形态全部入列后再对每种做 kana 变体」还是「逐形态紧跟其 kana 变体」
- desktop L2 的 `expandReadingCandidates` 是在两个 source 循环**内**还是**外**
- CLI L2 里 `base` / `surface` / `verbForms(base)` 三者的相对顺序
- CLI 的 `expandReadingCandidates(allTokens)` 相对 token 循环的位置

### R4 `isRecallContentPos` 入 core（Q26 = a）

- 把 `searchEngine.ts:67-74` 的 `isContentTokenPos` **原样搬进** `packages/core`（`pos-taxonomy.ts` 旁），改名 `isRecallContentPos`，desktop 改为 import。**行为零改变。**
- core 从此有**两个**词性谓词：`isContentPos`（ADR-0017 词频统计口径）与 `isRecallContentPos`（召回过滤口径）。它们是**两条不同口径的规则**，把两条都单一来源化比强行合并更符合 AGENTS.md「词性口径只能有 core 一处来源」。
- ⚠️ **必须在 ADR-0039 里写明「为什么有两个」**，否则未来的人会以为是残留重复而合并它们 —— 那会静默改变召回。
- 按 `packages/AGENTS.md` §验证重点：core 新增纯函数**必须**在 `packages/core/tests/` 有环境无关用例。

### R5 接线：jp-nlp → core 依赖边

R4 的谓词在 core，而 R1 的 builder 在 jp-nlp，jp-nlp 今天**不依赖** core。
- **采纳**：给 `packages/jp-nlp` 加 `@okashi/core: workspace:*` 依赖。理由：AGENTS.md 记载的依赖方向就是 `core ← 其余包`；`core` 零依赖，**不可能成环**；ADR-0017:30 反对的是反方向（jp-nlp → search）。
- **备选**（若判定新增依赖边过于侵入）：builder 接受注入的谓词 `isContentToken?: (pos: string) => boolean`，由 desktop 传 core 的 `isRecallContentPos`。规则仍单一来源于 core，但 builder 保持零跨包知识。
- 实现时先试采纳方案；若遇到构建/打包问题则退到备选，并把取舍记进 `closure-notes.md`。

### R6 修 CLI 的 romaji bug（Q28 = a，已批准的行为改变例外之三）

- CLI 侧把 `normalizeRomaji` 从 `false` 改为 `true`，使 `pnpm dev:cli -- search kawaii` 与 desktop 一致（今天返回 `No result`）。
- **必须是独立 commit**，并附带：①门禁词表**新增 romaji 探针**（如 `kawaii` / `damasu` / `itai`）②这些探针的 golden 在**本 commit 内**更新，使 diff 明确只显示 romaji 行为的变化。
- ⚠️ 其余回归词的 golden **不得**因本 commit 变化。若变了，说明改动溢出，回滚重做。

### R7 门禁：`tests/check-search-recall.mjs`（Q7 = b）

- 环境无关：**不需要任何曲库 DB、不需要真实路径**（候选生成是纯函数：词 → 分析 → 候选；DB 只在 `searchAny` 阶段才需要）。
- 需要分词词典（`pnpm fetch:dicts`，AGENTS.md 已把它列为新环境的既定前置，与 `pnpm install` 同级）。词典缺失时**失败并给出可操作提示**，不静默跳过。
- 断言：对门禁词表中的每个词，`buildSearchCandidates` 在 **desktop flag-set** 与 **CLI flag-set** 下的输出与已提交的 golden JSON **逐位相同**（顺序敏感）。
- 根 `package.json` 加入口 `check:search-recall`（AGENTS.md：决定长期保留的测试资产必须有明确发现与运行方式）。

### R8 门禁：`single-recall-orchestration`（Q29 = b）

在 `tests/check-architecture.mjs` 新增一条 gate：
- `scopes: ['apps/desktop/src/main', 'packages/cli/src']`（**首次把 `packages/cli` 纳入扫描**）
- `patterns`: `(expandKanaVariants|expandReadingCandidates|expandKanjiVariants|expandJapaneseVerbForms|SEARCH_CANDIDATE_BUDGET)\s*[=(]`
- `allowlist`: jp-nlp 里那一个共享模块（若 scope 不含 jp-nlp 则 allowlist 可为空）
- **不加** `analyzeForSearch`：它是共享原语的入口，两边合法调用；重复的是**分层编排**，不是分析调用。
- 这是启发式门禁（防的是「在 desktop / CLI 里重新实现一遍编排」这一具体复发现象），要在 ADR-0039 注明其局限。

### R9 文档失效点登记

`packages/search/README.md` 三处失效（子任务 5 执行）：
- `:12`「限制最多 16 个候选词」—— 假。预算是 **32** 且住在**调用方**，`searchAny` 只 trim+dedup（`search/src/index.ts:109`）
- `:19`「`lt.surface IN (...)`」—— 假。SQL 只匹配 `base_form` / `reading`（`:149`）
- `:41-43`「desktop 在上游负责候选生成」—— 今天为真，本任务落地后**变为假**

另：`packages/AGENTS.md` 与 `apps/desktop/AGENTS.md` 里的回归词散文清单应改为**指向** `pnpm check:search-recall`（保留词表本身作为人类可读摘要）。root `AGENTS.md` 的「⚠️ 已知未收敛：搜索召回…两处已分叉」整段在本任务落地后**失效**，必须删除或改写。

## 非目标

- **不修 UniDic 标点泄漏**（Q27 = b，记债）。它不违反架构边界、不是第二真相，只是规则漏项；修它会改变 UniDic 下的召回，落在「不改变搜索行为」禁区内。
- **不裁决** `expandVerbForms` / 整词优先 的分歧（记债 + 进 ADR 待议）。
- 不动 `packages/search`（R1 已说明）、不动排序/打分（`search/src/index.ts:241-288` 本来就是单一实现）、不动结果 limit（两边都无 limit）。
- 不改 CLI 的输出格式、`<matched surfaces>` 标注、per-row `time|rawText` dedup、`[video]` 徽标、`No result for:` 文案与 `exitCode`（`cli.ts:264-306`）。
- 不改 desktop 的 `groupSearchResults`（`searchEngine.ts:89-112`）、`SearchQueryMeta` / `GroupedSearchResult` 形状、HTTP 200/500（`queryHandlers.ts:72-80`）。
- 不动 analyzer 生命周期（desktop 的 `WorkerAnalyzer` 单例 `searchRuntime.ts:17,56-66` vs CLI 的进程内 `LinderaAnalyzer` `cli.ts:184`）—— 那是运行环境差异，不是重复实现。
- 不引入 NFC/NFKC 归一化（两边今天都没有，只在 `search/src/index.ts:116,254` 对 primaryTerm/rawText 做）。

## Acceptance Criteria

- [ ] `buildSearchCandidates` 存在于 `@okashi/jp-nlp`，是纯函数（无 IO / DB / Electron）
- [ ] `packages/search` **零改动**（`git diff --stat packages/search` 为空，README 除外——README 归子任务 5）
- [ ] `searchEngine.ts` 与 `cli.ts` 中都不再有本地的分层候选编排；两处都调 `buildSearchCandidates`
- [ ] `SEARCH_CANDIDATE_BUDGET` / `32` 只剩**一处**定义
- [ ] `searchEngine.ts:67-74` 的本地 `isContentTokenPos` 已删除，desktop 改用 core 的 `isRecallContentPos`
- [ ] `packages/core/tests/` 有 `isRecallContentPos` 的环境无关用例
- [ ] **golden 逐位相同**：`pnpm check:search-recall` 绿，且 R6 那个 commit **之外**的所有 commit 都不改动 golden JSON
- [ ] `pnpm check:architecture` 绿，含新增的 `single-recall-orchestration`，**无 `arch-gate:allow-*` 豁免**
- [ ] `pnpm typecheck` / `pnpm test` / `pnpm --filter @okashi/desktop build` 全绿
- [ ] 实机回归（desktop）：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます` 结果与收口前一致；`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風` 跨语言汉字一致，且日语汉字查询的 token 展示为日语词性/读音（ADR-0009）
- [ ] 实机回归（CLI）：`pnpm dev:cli -- search 食べる` 等非 romaji 词输出与收口前**逐字一致**；`kawaii` 从无结果变为有结果（R6）
- [ ] `pnpm build` 已在改 `packages/*` 后执行过（包间解析走 `dist`）

## Notes

- 决策依据见父任务 `../09-30-arch-closure/prd.md` §已决决策（Q7、Q24–Q29）。
- 本子任务是 ADR-0039 的第二大素材来源（与 Anki 并列）：必须写清「为什么落 jp-nlp 而不是 search」「为什么用参数固化分歧而不是裁决它」「为什么 core 有两个词性谓词」。
- **golden 捕获顺序是本任务的安全网，不可跳过或调换**：必须先有 golden，再动编排。见 `implement.md` 步骤 1–3。
