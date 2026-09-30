# 技术设计 — 搜索召回单一实现

## 1. 核心难题：如何**证明**零行为改变

两边的编排今天**零测试覆盖**，而 `slice(0,32)` 让候选数组的**插入顺序**成为可观察行为。所以「我觉得应该一样」不构成证据。

采纳的方案是 **golden 捕获 → 重构 → golden 比对**，且顺序不可调换：

```
步骤1  纯提取：把两边的内联编排各自抽成本地纯函数（零行为改变）
步骤2  golden 捕获：临时脚本调用这两个本地函数，dump 出候选数组到 JSON，提交 golden
步骤3  建共享 builder（jp-nlp），让两个本地函数改为委派它 + 各自 flag-set
        → 永久门禁 tests/check-search-recall.mjs 断言 golden 逐位相同
步骤4  删掉两个本地函数，executeSearch / handleSearch 直接调 builder
        → 门禁改为直接调 builder（两套 flag-set），golden 不变
步骤5  独立 commit：CLI 打开 normalizeRomaji + 新增 romaji 探针词 + 只更新这些词的 golden
```

关键性质：
- 步骤 2 的 golden 来自**当前真实代码**，不是来自我对代码的理解。
- 步骤 3/4 若 golden 变了，说明重构改变了行为 —— 立刻可见，而不是等到实机搜索才发现。
- 步骤 5 单独成 commit，使「有意的行为改变」与「无意的行为改变」在 git 历史上可区分。

## 2. golden 的层次：候选数组，不是命中结果

候选生成是**纯函数**：`词 → 分析 → 候选数组`。DB 只在 `searchAny` 阶段才需要。

所以 golden **不需要任何曲库库文件**，只需要分词引擎 + 词典。这让门禁：
- 环境无关（不依赖真实曲库路径，符合 AGENTS.md 对根 `tests/` 的硬要求）
- 快（不建库、不查库）
- 精确（比「命中集合相同」强得多 —— 命中集合相同但候选数组不同的情况，正是 `slice(0,32)` 边界上最危险的那类）

词典依赖：需要 `pnpm fetch:dicts`。AGENTS.md 已把它列为新环境的既定前置（与 `pnpm install` 并列写在同一行），因此它属于**声明过的项目资产**，不算「环境相关」。词典缺失时门禁**失败并打印可操作提示**（`请先执行 pnpm fetch:dicts`），**不静默跳过** —— 静默跳过等于门禁失效。

## 3. builder 的规范层序（⚠️ 推导草案，**已被 §3bis 的逐行核对结论取代**；保留供对照）

```
buildSearchCandidates(input, options) -> string[]

L1 词形层
   forms = options.normalizeRomaji
             ? [originalWord, normalizedWord, hiraganaWord]      // normalizeJapaneseInput 的三产出
             : [trimmedRawWord]
   if (options.hangulGuard && containsHangul(input)) forms = [trimmedRawWord]   // 绕过 wanakana
   push 每个 form；再 push 每个 form 的 expandKanaVariants
   if (options.expandVerbForms && isLikelyJapaneseText(input)) push expandJapaneseVerbForms(...)

L2 token 层
   for source of [jaPathOrAnalyzed, routed]:
     tokens = source 的 token 列表
     filtered = options.posFilter === 'content' ? tokens.filter(isRecallContentPos) : tokens
     for t of filtered:
        push t.base
        if (options.includeSurface) push t.surface
        if (options.expandVerbForms) push expandJapaneseVerbForms(t.base)
     push expandReadingCandidates(filtered)

L3 kanji 层
   for c of 目前所有候选: if (containsHan(c)) push expandKanjiVariants(c)

dedup（保留首次出现位置）→ slice(0, SEARCH_CANDIDATE_BUDGET)
```

`options.wordLayerOnly === true` 时在 L1 结束后立即 dedup（+ 按当前 desktop 早退路径的实际行为决定是否 slice）并返回。

⚠️ **上面的层序是从审计推导的草案，不是事实**。R3 列出的四个消歧点必须在步骤 1 逐行读代码时确定，并以**读到的实际顺序**为准修正本设计：
1. desktop L1 是「三形态全入列后再逐形态做 kana 变体」还是「逐形态紧跟其 kana 变体」
2. desktop L2 的 `expandReadingCandidates` 在 source 循环**内**还是**外**
3. CLI L2 里 `base` / `surface` / `verbForms(base)` 的相对顺序
4. CLI 的 `expandReadingCandidates(allTokens)` 相对 token 循环的位置

步骤 3 的 golden 比对会自动抓住这里猜错的地方 —— 但不要依赖它来「试出」正确顺序，那会把重构变成盲改。

## 3bis. builder 的规范层序（**定稿：2026-09-30 逐行核对 `searchEngine.ts:114-215` 与 `cli.ts:183-262` 后确认**）

四个消歧点全部有答案，据此定稿：

```
buildSearchCandidates(input, options) -> string[]
// 全程用一个「插入序去重」累加器（desktop 用 Set、CLI 用 seen+array，语义相同）

L1 词形层
   if (options.hangulGuard && containsHangul(trimmed)) → forms = [trimmed]，且**跳过 wanakana**
   else if (options.normalizeRomaji) → forms 按此顺序与条件：
        ① originalWord（若非空）
        ② normalizedWord（若非空）
        ③ hiraganaWord —— **仅当 ≠ normalizedWord 时**才加（searchEngine.ts:146；草案漏了这个条件）
   else → forms = [trimmed]
   push 全部 forms；**然后**对 forms 的快照逐个 push expandKanaVariants(form)
        （searchEngine.ts:150-154 遍历快照 ⇒ 变体自身不再被展开，非递归）
   if (options.expandVerbForms && isLikelyJapaneseText(word)) push expandJapaneseVerbForms(word)   // cli.ts:213-217

  ⇒ desktop = normalizeRomaji:true + hangulGuard:true + expandVerbForms:false
  ⇒ CLI     = normalizeRomaji:false + expandVerbForms:true

L2 token 层
   sources = [jaPath?.length ? jaPath : routed, routed]      // 两边等价，见 §4
   for tokenSource of sources:
     tokens = tokenSource ?? []
     filtered = options.posFilter === 'content' ? tokens.filter(isRecallContentPos) : tokens
     for t of filtered:                                       // cli.ts:223-229 的顺序
        push t.base?.trim()（非空才 push）
        if (options.includeSurface) push t.surface
        if (options.expandVerbForms && isLikelyJapaneseText(t.base)) push expandJapaneseVerbForms(t.base)
     push expandReadingCandidates(filtered)                   // **token 循环外、source 循环内**

L3 kanji 层
   for seed of 累加器的快照:                                   // desktop :191 / CLI :237，都遍历快照 ⇒ 非递归
     if (containsHan(seed)) push expandKanjiVariants(seed)

dedup 已随累加器完成 → 返回**完整列表**（不截断）
```

**预算截断刻意不放进 builder**：desktop 在 `searchEngine.ts:199` 做 `[...set].slice(0,32)`，CLI 在 `cli.ts:250` 的**调用点**做 `candidates.slice(0,32)`。两处都是「拿到完整候选后再截」，所以 builder 返回完整列表、截断归调用方 —— 这样 `SEARCH_CANDIDATE_BUDGET` 常量可以移进 jp-nlp 单一持有，而 desktop 的早退路径**不截断**这一差异（见 §6）也能自然表达。

### 消歧点答案

| 消歧点 | 答案 | 证据 |
| --- | --- | --- |
| 1. desktop L1 是「三形态全入列后再逐形态做 kana 变体」还是「逐形态紧跟其变体」 | **三形态全入列后再做**，且遍历快照（非递归） | `searchEngine.ts:140-154` |
| 2. desktop L2 的 `expandReadingCandidates` 在 source 循环内还是外 | **source 循环内、token 循环外** | `searchEngine.ts:175-188` |
| 3. CLI L2 里 base / surface / verbForms 的相对顺序 | **base → surface → verbForms(base)**，逐 token | `cli.ts:223-229` |
| 4. CLI 的 `expandReadingCandidates` 位置 | 与 desktop **同构**（source 循环内、token 循环外） | `cli.ts:221-234` |

### 核对时新发现、草案漏掉的两点

1. **`hiraganaWord` 是有条件加入的**：仅当 `!== normalizedWord`（`searchEngine.ts:146`）。若无条件加，虽然去重会吃掉重复项，但**插入序会变**，进而影响 `slice(0,32)` 的存活者。
2. **CLI 的動詞変形有两道 `isLikelyJapaneseText` 闸**：L1 对 `word`（`cli.ts:213`）、L2 对**每个** `token.base`（`cli.ts:225`）。builder 必须两处都保留，否则非日语 token 会被多展开一批变体、挤占预算。

### `isRecallContentPos` 搬进 core 时必须原样保留的三步

desktop 的 `isContentTokenPos(pos?: string)`（`searchEngine.ts:67-74`）：① `pos?.trim() ?? ''` ② **空串返回 `false`** ③ `!(startsWith('助詞') || startsWith('助動詞') || startsWith('記号'))`。
第 ② 步尤其不能丢：少了它，`pos` 缺失的 token 会从「排除」变成「放行」，静默改变召回。core 测试必须钉住这一条。

## 4. 已推导为「不可观察」的分歧

双路分析源：desktop `[analyzed, routed]`（`analyzed = jaPath?.length ? jaPath : routed`）vs CLI `[jaPath, routed]`。
- jaPath 非空：两边都是 `[jaPath, routed]`，相同。
- jaPath 为空：desktop 是 `[routed, routed]`，dedup 保留首次出现 → 等价于 `[routed]`；CLI 是 `[空, routed]` → `[routed]`。**插入序相同。**

因此 builder 用统一的 `[jaPath?.length ? jaPath : routed, routed]` 即可，无需为它开 flag。步骤 1 仍需逐行复核这个推导。

## 5. `posFilter` 与 core 的接线（R4 + R5）

`isRecallContentPos` 搬进 core 后，builder 需要它。jp-nlp 今天不依赖 core（deps 仅 `lindera-nodejs` + `wanakana`），core 零依赖。

**采纳方案**：`packages/jp-nlp/package.json` 加 `"@okashi/core": "workspace:*"`。
- AGENTS.md 记载的依赖方向就是 `core ← 其余包`，这条边是被 sanction 的方向。
- core 零依赖 ⇒ **结构上不可能成环**。
- ADR-0017:30 反对的是**反方向**（把 jp-nlp 拉进 `packages/search`），与此无关。
- 风险：desktop 打包时 jp-nlp 会带上 core。core 是纯类型 + 纯函数，无 native 绑定，影响可忽略。

**备选方案**（若采纳方案遇到构建/打包问题）：builder 接受注入谓词
```
posFilter?: { kind: 'none' } | { kind: 'content'; predicate: (pos: string) => boolean }
```
desktop 传 core 的 `isRecallContentPos`，CLI 传 `{kind:'none'}`。规则仍单一来源于 core，builder 保持零跨包知识。代价是 API 略啰嗦、且「用哪条谓词」的决定权回到了调用方（弱化单一真相）。

选备选方案时必须在 `closure-notes.md` §ADR-0039 素材 记录原因。

## 6. `wordLayerOnly` 与整词优先早退

`searchEngine.ts:76-87` 的 `shouldPreferWholeWordSearch`（无空白 && ≥2 个 content token && **全部**是 `動詞*`）与 `:158-172` 的早退是**调用方控制流**，不进 builder。理由：它决定的是「搜几次、用不用 `primaryTerm`」，不是「候选怎么生成」。

desktop 保留：
```
if (shouldPreferWholeWordSearch(...)) {
  const wordOnly = buildSearchCandidates(input, { ...DESKTOP_OPTIONS, wordLayerOnly: true })
  const hits = await searchAny(wordOnly)          // ⚠️ 注意：不带 primaryTerm
  if (hits.length) return group(hits)
}
const candidates = buildSearchCandidates(input, DESKTOP_OPTIONS)
...searchAny(candidates, { primaryTerm: originalWord })
```

⚠️ 早退路径**不带 `primaryTerm`** 意味着换了排序键（`search/src/index.ts:241-288` 的 whole-strength 打分依赖它）。这是既有行为，**必须原样保留**，不要因为「看起来像 bug」而顺手补上 —— 那会改变多動詞查询的排序。

⚠️ **早退路径还刻意不做预算截断**（2026-09-30 逐行核对确认）：`searchEngine.ts:159` 直接把 `expandedWholeWordCandidates` 整个交给 `searchAny`，**没有** `.slice(0, 32)`；返回的 `query.candidates`（`:167`）也是未截断的那份。而正常路径在 `:199` 截断、`:211` 返回截断后的那份。这正是「builder 返回完整列表、截断归调用方」这个分工的实证依据 —— 若把截断塞进 builder，早退路径的行为就会被静默改变。

触发条件（`shouldPreferWholeWordSearch`，`searchEngine.ts:76-87`）：`normalizedWord` 非空且**不含空白** && content token **≥2 个** && 它们**全部** `pos` 以 `動詞` 开头。注意它用的 content 判定是 `isContentTokenPos`（即将搬进 core 的 `isRecallContentPos`），所以 R4 的搬迁会**同时影响这条早退判定** —— golden 里必须包含一个能触发早退的多動詞查询，否则这条路径的重构无从验证。

## 7. 门禁设计（R7 + R8）

### `tests/check-search-recall.mjs`

- 词表：`可愛い` `かわいい` `痛い` `押し寄せる` `仕込む` `騙す` `だます` `梦` `铁` `鐵` `愛` `風`（+ 步骤 5 新增的 romaji 探针 `kawaii` `damasu` `itai`）
- 每个词 × 两套 flag-set（desktop / cli）→ 候选数组
- golden 存 `tests/fixtures/search-recall-golden.json`，**顺序敏感**逐位比对
- 失败输出要能定位：打印「词 / flag-set / 期望长度 vs 实际长度 / 第一个不同的下标与两侧值」
- 根 `package.json` 加 `"check:search-recall": "node tests/check-search-recall.mjs"`

### `single-recall-orchestration` gate

```js
{
  id: 'single-recall-orchestration',
  title: '召回编排只有一份实现（jp-nlp buildSearchCandidates）',
  scopes: ['apps/desktop/src/main', 'packages/cli/src'],   // ← 首次纳入 packages/cli
  patterns: [/(expandKanaVariants|expandReadingCandidates|expandKanjiVariants|expandJapaneseVerbForms|SEARCH_CANDIDATE_BUDGET)\s*[=(]/],
  allowlist: [],   // scope 不含 jp-nlp，故无需 allowlist
}
```

- **不含 `analyzeForSearch`**：它是共享原语入口，两边合法调用；重复的是分层编排。
- 这是**启发式**门禁：它防的是「有人在 desktop / CLI 里重新调这些原语拼一套编排」这一具体复发现象，不能证明语义唯一。局限要写进 ADR-0039。
- 这条 gate 首次把 `packages/cli/src` 纳入 `check:architecture` 的扫描范围 —— 顺手消除了「CLI 从来不被门禁扫」这个盲区（虽然只覆盖召回这一个维度）。

## 8. CLI romaji 修复的隔离（R6）

步骤 5 必须做到：
- 只改 CLI 传入 builder 的 `normalizeRomaji: false → true`
- 只新增 romaji 探针词的 golden 条目
- `git diff tests/fixtures/search-recall-golden.json` 中**既有 13 个词的两套 flag-set 全部无变化**

若既有词的 golden 变了 → 说明 `normalizeRomaji` 影响溢出了 romaji 输入（例如 kana 输入也被 wanakana 改写），必须回滚查因。⚠️ 这是一个真实风险：`normalizeJapaneseInput`（`normalize.ts:28-47`）对**所有**输入都跑 `toKana(...,{IMEMode:true})` 再 `toHiragana`，纯假名输入理论上应幂等，但必须用 golden 证明，不能假设。

**这也意味着**：如果 golden 显示 CLI 打开 `normalizeRomaji` 后既有词也变了，那么 R6 就**不是**一个孤立的 bug 修复，而是一次范围更大的 CLI 行为改变 —— 此时应停下来把它退回债务清单，只保留 R1–R5 的参数化收敛。这个中止条件必须在步骤 5 明确判定。

## 9. 不做的事

- 不动 `packages/search`（含其排序、`SearchQueryError` 错误模型、`searchAny` 签名）。
- 不引入 NFC/NFKC。
- 不统一两边的 `primaryTerm` 用法（desktop 早退路径刻意不带，见 §6）。
- 不给 builder 加缓存 / 异步 / DB 访问 —— 它必须是纯函数，否则无法做 golden 比对。
- 不把 CLI 的输出格式抽象成共享层（那是表现层，两边本就该不同）。
- 不合并两个 analyzer 生命周期实现（运行环境差异，非重复）。

## 10. 回滚

| 阶段 | 回滚动作 |
| --- | --- |
| 步骤 1（纯提取） | revert；golden 尚未存在，无副作用 |
| 步骤 2（golden + 临时脚本） | revert；临时脚本删除，golden 保留也无害（无人消费） |
| 步骤 3（共享 builder + 委派） | revert 步骤 3；两个本地函数恢复内联实现，golden 仍可被临时脚本消费 |
| 步骤 4（删本地函数） | revert 步骤 4；门禁需同步回退到调本地函数的形态 —— ⚠️ 因此**步骤 3 与步骤 4 的门禁脚本版本必须各自可运行** |
| 步骤 5（CLI romaji） | revert 步骤 5 + 其 golden 变更；R1–R4 的成果完整保留 |
| 步骤 6（两条 gate） | revert；不影响任何运行时行为 |

⚠️ 步骤 4 的门禁形态问题是唯一的回滚陷阱：若门禁在步骤 3 时调本地函数、步骤 4 时改调 builder，则两步必须**同 commit 或门禁同时兼容两种形态**。最简单：门禁从步骤 3 起就**直接调 builder**（两套 flag-set），不依赖本地函数是否存在。这样步骤 4 只删调用方，门禁无需改动。
