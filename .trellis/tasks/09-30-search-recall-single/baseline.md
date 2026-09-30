# baseline.md — 搜索召回单一实现（09-30-search-recall-single）执行结果

> 步骤 0.6 与步骤 1–6 的执行记录。步骤 7（Electron 实机回归）与步骤 8/9（文档登记由 closure-notes 承接、desktop build 由主会话统一跑）不在本次范围。
> **未做任何 `git commit` / `git add`** —— 全部改动留在工作树待审。

## 0. 交付摘要

召回候选编排从「desktop `searchEngine.ts` + CLI `handleSearch` 各一份」收敛为 `@okashi/jp-nlp` 的**单一参数化实现** `buildSearchCandidates`。desktop 侧**零行为改变**（golden 逐位证明 + CLI stdout 逐字证明）；CLI 侧只有一处有意的行为改变（romaji 归一化，R6），其影响被 golden 证明**只落在三个 romaji 探针词**。

### 最终签名与 flag（报告项 ②）

```ts
async function buildSearchCandidates(
  input: string,
  analyzer: SearchCandidateAnalyzer,     // { analyze; analyzeForSearch? } —— desktop 的 WorkerAnalyzer 与 CLI 的 LinderaAnalyzer 都满足
  options?: SearchCandidateOptions
): Promise<SearchCandidateBuild>          // { wordLayer; candidates; normalized; analyzed }
```

- **flag 默认值**：`normalizeRomaji=false`、`hangulGuard=false`、`expandVerbForms=false`、`posFilter='none'`、`includeSurface=false`（全默认 = 最保守，即「不归一化、不扩展、不过滤」）。
- **desktop 传** `SEARCH_CANDIDATE_PRESETS.desktop` = `{normalizeRomaji:true, hangulGuard:true, expandVerbForms:false, posFilter:'content', includeSurface:false}`。
- **CLI 传** `SEARCH_CANDIDATE_PRESETS.cli` = 收口前 `{normalizeRomaji:false, hangulGuard:false, expandVerbForms:true, posFilter:'none', includeSurface:true}`；**步骤 5 后** `normalizeRomaji` 改为 `true`（R6，唯一有意的行为改变）。
- **`SEARCH_CANDIDATE_BUDGET = 32`** 单一来源于 jp-nlp；**截断动作留在调用方**：desktop 正常路径 `candidates.slice(0, BUDGET)`、早退路径不截断；CLI 在 `cli.ts` 调用点 `candidates.slice(0, BUDGET)`。

### ⚠️ 与 design.md §6 草案的一处刻意偏离（重要，报告项 ⑨）

design.md §6 的伪代码让 desktop 早退判定后**再次调用** `buildSearchCandidates(..., {wordLayerOnly:true})` 取 L1。但早退判定需要 `analyzed` 的 token，而 `analyzed` 来自 `analyzeForSearch`——若照草案分两次调用，会产生**第二次 analyzer 往返**（desktop 走 WorkerAnalyzer，是跨线程请求），这是原实现没有的运行时行为。

因此实现改为：**builder 恒返回 `wordLayer` 字段**（L1 快照），`executeSearch` 只调**一次** builder，早退路径直接消费 `wordLayer`、正常路径消费 `candidates`。这既满足「builder 能只返回 L1」的意图（§6 / 铁律 7），又不引入第二次分析往返。`wordLayerOnly` 这个 flag 因此**没有落地**——它属于「无 ADR 依据的抽象」，而 `wordLayer` 字段是零成本的既有产物。早退路径**不带 `primaryTerm`、不做 32 截断**两条既有行为原样保留（`searchEngine.ts` 内有显式警告注释）。

---

## 1. 六个步骤的 commit 边界与文件清单（报告项 ①）

**均未提交**；下列为建议的 commit 切分（步骤 5 必须独立成 commit）。

| 步骤 | 建议 commit message | 触及文件 |
| --- | --- | --- |
| 1 纯提取 | `refactor(search): 提取 desktop / CLI 的候选编排为本地纯函数（零行为改变）` | `searchEngine.ts`（抽出 `buildDesktopCandidates`）、`cli.ts`（抽出到 `packages/cli/src/search-candidates.ts`，临时文件） |
| 2 golden 捕获 | `test(search): 捕获召回候选 golden（13 词 × desktop/CLI 两套编排）` | 新增 `tests/fixtures/search-recall-golden.json`；临时脚本 `scripts/dump-search-candidates.mjs` **用完已删** |
| 3 共享 builder + 委派 + 门禁 | `refactor(jp-nlp)!: 召回候选编排收敛为单一实现 buildSearchCandidates` | 新增 `packages/jp-nlp/src/search-candidates.ts`；`jp-nlp/src/index.ts`、`jp-nlp/package.json`（+`@okashi/core`）、`pnpm-lock.yaml`；`core/src/pos-taxonomy.ts`（+`isRecallContentPos`）、`core/src/index.ts`、`core/tests/pos-taxonomy.test.ts`；`searchEngine.ts`/`cli.ts` 委派；新增 `tests/check-search-recall.mjs`；root `package.json`（+`check:search-recall`） |
| 4 删本地函数 | `refactor(search): desktop / CLI 直接调用共享召回编排，删除本地拷贝` | `searchEngine.ts`（删 `buildDesktopCandidates` + `isContentTokenPos` + `normalizeSearchWord`，改用 core `isRecallContentPos`）、`cli.ts`（直接调 builder）、**删除** `packages/cli/src/search-candidates.ts` |
| 5 CLI romaji（**独立**） | `fix(cli): 搜索输入做 romaji→假名归一化，与桌面端一致` | `packages/jp-nlp/src/search-candidates.ts`（`PRESETS.cli.normalizeRomaji` false→true）、`tests/check-search-recall.mjs`（+3 探针）、`tests/fixtures/search-recall-golden.json`（仅 3 探针的 cli 条目）；临时脚本 `scripts/update-romaji-probe-golden.mjs` **用完已删** |
| 6 arch gate | `test(arch): 召回编排单一实现门禁（首次覆盖 packages/cli）` | `tests/check-architecture.mjs`（+`single-recall-orchestration` gate + 夹具自检） |

> 步骤 1 的 CLI 编排曾临时落 `packages/cli/src/search-candidates.ts`（因 `cli.ts` import 即执行 `main()`，golden 捕获脚本无法直接 import `cli.ts`）；步骤 4 已删除该临时文件。

---

## 2. golden 逐位比对结论（报告项 ③ —— 铁律 2）

**步骤 3、步骤 4 后 golden 相对步骤 2 零改动**，用 sha256 逐位证明：

| 时点 | `tests/fixtures/search-recall-golden.json` sha256 | 结论 |
| --- | --- | --- |
| 步骤 2 捕获后 | `5286639acb18a37ca95b5f7550ef56ef99fe7ea6fadba996e2e46228593686e4` | 基准（13 词） |
| 步骤 3 后（建 builder + 委派） | `sha256sum -c` → **OK** | 零改动 ✅ |
| 步骤 4 后（删本地函数） | `sha256sum -c` → **OK** | 零改动 ✅ |
| 步骤 5 后（CLI romaji，**允许变**） | `e542ea43cf0a6716a2d2e6a7b313ddb503905adac1940eafe0d0a50fbcbd95d1` | 16 词（+3 探针）；见 §3 中止判定 |

`pnpm check:search-recall` 在步骤 3、4、5、6 之后**每次都绿**（3 tests pass），且**门禁直接调 `buildSearchCandidates`（两套 preset）**，不依赖步骤 1 的本地函数是否存在（规避 design.md §10 的回滚陷阱）。步骤 3 一次通过——builder 层序按 design.md **§3bis** 实现，未触发「golden 变了」的返工。

---

## 3. 步骤 5 中止判定结果（报告项 ④ —— 铁律 4）

**判定：通过，不触发中止。** `normalizeRomaji` 打开后**没有溢出到非 romaji 输入**。

程序化比对（步骤 5 翻转 preset 前 `cp` 一份 golden，翻转后逐词 `JSON.stringify` 对比）：

- **既有 13 个词** × 两套 flag-set（desktop / desktopWordLayer / cli）**全部逐字零变化**（脚本断言 `violations===0`，打印 `ABORT-CHECK PASSED`）。
- **3 个 romaji 探针的 desktop 条目零变化**（desktop 一直是 `normalizeRomaji:true`，本就不受影响）；只有 **cli 条目**如预期改变：

| 探针 | cli 收口前（`normalizeRomaji:false`，bug 现状） | cli 收口后（`true`） |
| --- | --- | --- |
| `kawaii` | `["kawaii"]`（字面 romaji，SQL 匹配不到假名 → `No result`） | `["kawaii","かわいい","カワイイ"]` |
| `damasu` | `["damasu"]` | `["damasu","だます","ダマス", …動詞変形共 27 项]` |
| `itai` | `["itai"]` | `["itai","いたい","イタイ"]` |

- **实机（步骤 5.5）**：`pnpm dev:cli -- search kawaii` 从收口前的 `No result` 变为**有多条命中**（音频 + 视频行，`<かわいい>` 标注正常），与 desktop 搜 `kawaii` 的候选口径一致。

R6 因此**保留交付**，无需退回债务。

---

## 4. 整词优先早退触发词（报告项 ⑤）

**触发词 = `食べて寝る`**（已进 golden 词表第 13 位）。

确认方法（用 `shouldPreferWholeWordSearch` 的**同款逻辑**实测，非推断）：临时探针脚本用 `analyzeForSearch` 取其 `analyzed` 路 token，套用 desktop 的三段判据：

- tokenization：`食べ/動詞-自立 | て/助詞-接続助詞 | 寝る/動詞-自立`
- `normalizedWord`=`食べて寝る`，无空白 ✅
- content token（过 `isRecallContentPos`，排除 `て` 助詞）= `[食べ, 寝る]`，**≥2** ✅
- 二者 `pos` 全部 `startsWith('動詞')` ✅
- → `triggers=true`（探针打印 `earlyExit=true`）

对照：`泣き叫ぶ` / `守り抜く` 是**单** content token（`triggers=false`），印证判据；`泣いて食べる`/`歩いて走る`/`咲いて散る` 等也 `triggers=true`，选 `食べて寝る` 作词表代表。**关键**：早退判定用的 content 谓词正是搬进 core 的 `isRecallContentPos`，因此这个词同时验证了「谓词搬迁未改变早退判定」——golden 里 `食べて寝る.desktopWordLayer=["食べて寝る"]` 钉住了早退路径实际消费的 L1 数组。

（探针脚本 `scripts/probe-whole-word-trigger.mjs` 用完已删。）

---

## 5. CLI stdout 与基线比对结论（报告项，含步骤 0.6）

基线文件：`.trellis/tasks/09-30-search-recall-single/cli-baseline.txt`（`食べる` / `可愛い` / `押し寄せる` 三条 `pnpm dev:cli -- search <词>` 的完整 stdout，364 行，步骤 1 之前捕获；三条 exit=0、stderr 空）。

每个改动步骤后重跑三条命令并 `diff -q` 基线：

| 步骤 | 食べる | 可愛い | 押し寄せる |
| --- | --- | --- | --- |
| 1（纯提取） | IDENTICAL | IDENTICAL | IDENTICAL |
| 3（委派 builder） | IDENTICAL | IDENTICAL | IDENTICAL |
| 4（删本地函数） | IDENTICAL | IDENTICAL | IDENTICAL |
| 5（CLI romaji） | IDENTICAL | IDENTICAL | IDENTICAL |
| 最终 | IDENTICAL | — | — |

**非 romaji 三条命令 stdout 全程逐字一致**——包括输出格式、`<matched surfaces>` 标注、`[video]` 徽标、相关性排序。（`kawaii` 是 romaji 探针，按 R6 从 `No result` 变为有结果，属已批准的有意改变，不在「逐字一致」约束内。）

---

## 6. `isRecallContentPos` 搬迁后 core 测试钉住的行为（报告项 ⑥）

`packages/core/tests/pos-taxonomy.test.ts` 新增 4 组用例（+`import { isRecallContentPos, isSymbolPos }`）：

1. **排除** `助詞* / 助動詞* / 記号*`（前缀匹配，含子类型）。
2. **放行** 实词（名詞/動詞/形容詞/形状詞/副詞）**以及 `unknown` / `接続詞` / `感動詞`**——并**对照断言** `isContentPos` 对这三类返回 `false`，用测试钉死「两个谓词不可合并」（合并会静默改变召回）。
3. **空/缺失词性返回 `false`**：`''` / `'   '`（trim 后空）/ `undefined` / `null` 全部 `false`——这是搬迁三步里最易丢的第②步（丢了会让 `pos` 缺失 token 从排除变放行）。
4. **已知债务 Q27 钉成「有意为之」**：显式断言 `補助記号-句点` / `補助記号-読点` / `空白` / `symbol` / `SY` 当前**返回 `true`（不被排除）**，并对照 `isSymbolPos('補助記号-句点')===true` 说明「core 有覆盖这些的口径，但召回口径刻意不采用」。注释写明：修它=改变 UniDic 下召回，落在禁区；未来若要修必须连同 golden 一起显式变更。

`pnpm --filter @okashi/core test` → 26 pass（原 22 + 新 4）。

---

## 7. 门禁「会红」验证（报告项 ⑦ —— 铁律：不验证会红的门禁等于没有门禁）

**验证通过。** 在 `searchEngine.ts` 末尾临时追加一行 `const gateRedProbe = (term) => expandKanjiVariants(term);`，`pnpm check:architecture` **报红**：

```
[arch-gate] single-recall-orchestration: violations=1 exemptions=0
架构门禁失败（1 条）：
  single-recall-orchestration
    apps/desktop/src/main/services/searchEngine.ts:145  期望：候选编排只在 @okashi/jp-nlp 的 buildSearchCandidates…
```

随后清理探针时**发生一次操作事故，如实记录**：误用 `git checkout -- apps/desktop/src/main/services/searchEngine.ts` 清理临时行，把该文件**整体还原到了 HEAD**（步骤 1/3/4 对它的改动一并被回退）。发现后立即从 HEAD 状态**重建**了步骤 4 的最终形态（与事故前的编辑产物内容一致：同款 import、`isRecallContentPos` 判定、单次 builder 调用、早退不带 primaryTerm/不截断），并重新验证：

- `pnpm --filter @okashi/desktop typecheck` 通过；
- `pnpm check:search-recall` 绿（golden sha256 未变）；
- `pnpm check:architecture` 绿（`single-recall-orchestration: violations=0`）；
- grep 确认无 `gateRedProbe` / `expandKanjiVariants` / `isContentTokenPos` / `normalizeSearchWord` 残留；
- 全文复读确认 `groupSearchResults` / 响应形状 / 错误文案与 HEAD 一致、编排段与步骤 4 设计一致；
- 最终 CLI 冒烟（`食べる`）与基线逐字一致（CLI 路径本就不经过该文件，属额外保险）。

⚠️ 请主会话审 diff 时对 `searchEngine.ts` **多看一眼**：它的最终态是「事故后重建 + 上述五项验证」，而非一次性连续编辑的产物。重建后未再改动该文件。

此外，`check-architecture.mjs` 内新增**夹具自检**（环境无关，`os.tmpdir()` 自造目录）：`夹具：single-recall-orchestration 检出调用方重写编排，放行合法消费形态` —— 断言 desktop 侧预算字面量定义 + 三处原语调用命中 4 次、CLI 侧命中 1 次，而 import 清单 / `slice(0, BUDGET)` / `buildSearchCandidates(...)` / 注释行**不命中**（证明合法消费形态不误伤）。

---

## 8. 六项验证命令实际结果（报告项 ⑧）

| 命令 | 结果 |
| --- | --- |
| `pnpm typecheck` | **9/9 项目 Done，零 error**（含 apps/desktop、packages/cli；不跑 desktop build，遵守并行约束） |
| `pnpm test` | **全绿**：core / tts / jp-nlp / lyric-parser / dictionary / search / indexer / cli 8 个包全部 Done，fail 0 |
| `pnpm check:architecture` | **pass 9 / fail 0**；5 条 gate 全 `violations=0 exemptions=0` |
| `pnpm check:search-recall` | **pass 3 / fail 0**（词表≡golden 键、desktop 两套、cli 一套） |
| `pnpm --filter @okashi/jp-nlp build` | **成功** |
| `pnpm --filter @okashi/core build` | **成功** |

补充自查（铁律 3 / 5 / 6）：
- `git diff --stat packages/search/src` → **空**（`packages/search` 源码零改动）。
- `grep -rn "isContentTokenPos" apps/desktop/src` → **零命中**。
- `grep "SEARCH_CANDIDATE_BUDGET\|= 32" searchEngine.ts cli.ts` → 只剩 **import + slice 消费**，无 `= 32` 字面量定义（单一来源在 jp-nlp）。
- `grep -rn "arch-gate:allow-" apps/desktop/src packages/cli/src packages/jp-nlp/src packages/core/src` → **零命中**（无活豁免）。
- eslint（改动文件）零报错；prettier `--check`（改动文件）全绿。
- 临时脚本 `scripts/dump-search-candidates.mjs` / `scripts/update-romaji-probe-golden.mjs` / `scripts/probe-whole-word-trigger.mjs` **均已删除**；`git status` 无 `scripts/` 残留。

---

## 9. 拿不准 / 认为 design 需修订的点（报告项 ⑨ —— 宁可多报）

1. **§6 的 `wordLayerOnly` 草案会造成第二次 analyzer 往返**（见 §0「刻意偏离」）。已改为 builder 恒返回 `wordLayer` 字段、`executeSearch` 只调一次。这是对 design 的**改良**，不是违背意图；但 design.md §6 伪代码与 R2 flag 表里的 `wordLayerOnly` 应在文档子任务据此更新。

2. **门禁词表 vs golden 键的强一致**：`check-search-recall.mjs` 用一条 test 断言 `[...Object.keys(golden)].sort() === [...WORDS].sort()`，加词必须同步捕获 golden。步骤 5 加 3 探针时两者同步更新，未破坏该不变量。

3. **golden 的词典口径**：门禁与捕获都**固定 ipadic 默认 + cc-cedict 双路、不加载用户词典、不读 settings.json 的词典选择**（否则 golden 会随机器/用户词典变化，违反环境无关）。这与 CLI 实机（用 `effectiveJa` 生效词典 + 用户词典）是**不同口径**——golden 钉的是「编排逻辑」而非「某台机器某套词典的具体 token」，两者分工不同。已在 `check-search-recall.mjs` 头注释写明。若未来默认词典变更，golden 需显式重新捕获。

4. **`analyzeForSearch` 不在 gate pattern 内**（按 design §7 / R8）：它是共享原语入口，desktop 与 CLI 都合法调用；`single-recall-orchestration` 只防「重新拼分层编排」。这是启发式门禁的**已知局限**（不能证明语义唯一），已记入 closure-notes §ADR-0039 素材。

5. **步骤 1 的 CLI 临时文件**：`packages/cli/src/search-candidates.ts` 是过渡产物，步骤 4 已删。若审阅 git 历史（本任务未提交，无历史），不会看到它——它只存在于工作树的中间态，最终态 `git status` 无此文件。

6. **并行作业**：全程未跑 `pnpm --filter @okashi/desktop build`、未启动 Electron/dev server；desktop 侧仅用 `tsc --noEmit` 验证。`pnpm typecheck` / `pnpm test` 覆盖了另一 agent 正在改的 `packages/tts`——本轮多次运行均绿，未观察到并发写入损坏。
