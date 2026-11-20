# ADR-0008: 采用 Lindera（lindera-nodejs）为多语言形态素分析引擎

- **Status:** Accepted
- **Date:** 2026-08-06（调研定案，同日 0.8.0 实施完成）

> **修订注记（2026-09-30，ADR-0039）**：本 ADR 的决策**仍然有效**，此注记只更正正文里已漂移的路径引用 —— `docs/plan/分词功能优化.md`（该目录已不存在）、`scripts/fetch-dicts.mjs` 与 `scripts/fetch-lindera-dicts.mjs`（实际文件是 `scripts/fetch-lindera-dicts.mts`，TypeScript 后缀）。按 ADR 冻结纪律**正文不改**，在此登记以免读者按失效路径去找文件。

> **修订注记（2026-10-05，0.44.0）**：引擎绑定升级 `lindera-nodejs@5.0.1` → `lindera@6.2.0`（npm 包自 v6.0.0 起改名，平台包 `lindera-<platform>`；`tokenize` 返回纯数据对象，字段名不变，映射层零改动）。v6 起**未知词长度梯默认开启**——OOV 汉字/假名连续段可合并为多字词，日语分词产出与 v5 不再逐位一致（全库派生数据口径变化）；v6.1 起 ko-dic 左空格罚分默认开启（含空格韩文文本切分变化）。词典二进制格式自 v5.3.0 起为 v2（`dict.da` → `dict.trie` + `dict.valsidx`），全部词典已按 6.2.0 重新下载，`line_token_cache` 前缀升 `lindera-v9:`，**需一次全库重建**。回归与实测见 `change-log/0.44.0.md`；SudachiDict 随之可用（ADR-0020 注记）。

> **修订注记（2026-11-16）**：包已从 `packages/jp-nlp` / `@okashi/jp-nlp` 改名为 `packages/nlp` / `@okashi/nlp`。本文正文中的旧名按 ADR 冻结纪律保留为历史记录；当前代码与文档以新名为准。

> **修订注记（2026-11-20）**：`containsKana()` 不再把假名区的 `・` / `ー` / `ヽ` / `ヾ` / `゠`（以及半角长音符 `ｰ`）当作假名字母。`Trust・Last`、`R・O・M・A・N・T・I・C` 这类纯拉丁行现在按 `en` 路由，不再交给日语分析器；含真实假名的行仍按行级规则走 `ja`。这是路由边界修正，不是 token 级语种重分类，`Token.lang` 仍表示分词路由语种。

> **修订注记（2026-11-20，token 级）**：上一条注记中「`Token.lang` 仍表示分词路由语种」已由 ADR-0072 取代。现 `Token.lang` 表示 token 自身语言；行路由由 `detectLanguage()` 单独决定。日文混排行可同时产出 ja/en token，英语 token 使用英语分析器的 UPOS/lemma，不再继承日语词性与读音。

## Context

okashi 计划把分词从"仅日语"扩展为中日韩英四语词性分词。现行引擎 `sudachi@0.1.5`（sudachi.rs 的第三方 WASM wrapper）已被 ADR-0007 实测定性：每次 `tokenize` 固定开销 200–400ms、冷启动 ~7s、164MB 词典内嵌单文件、上游 2021 年停更。围绕它积累的三笔架构债（`\n` 拼接批量分词、两阶段入库 + `line_token_cache`、worker 编译产物入口）证明了 wrapper 层开销已是系统主矛盾。

2026-08-06 调研（详见 [docs/plan/分词功能优化.md](../plan/分词功能优化.md)）核实的关键事实：

1. `lindera-nodejs@5.0.1`（MIT，napi-rs）为 Lindera 官方 Node 绑定，当日发布、维护极活跃；6 平台 prebuilds（含 win32-x64-msvc），无需自建 Rust 工具链，与 ADR-0005 的 N-API prebuilt 路线同构。
2. Lindera 以词典切换覆盖 ja（IPADIC 15.1MB / UniDic 51.9MB / NEologd 291MB）、ko（ko-dic 34.8MB）、zh（CC-CEDICT 10.0MB / Jieba 23.7MB），zip 均从 GitHub Releases 分发；API 含 decompose 模式（≈ sudachi Mode C）、用户词典（CSV 三列）、filters、N-best。
3. 三套词典 schema 核实：IPADIC 提供 base_form/reading（片假名）/pronunciation；CC-CEDICT 提供 pinyin/繁简体/英文释义；**ko-dic 无 lemma 字段**（官方 README 明示）。
4. Lindera 无英语支持；英语需内置轻量 tokenizer（正则切词 + lowercase）。
5. 反证记录：Vaporetto 官方基准（2022）中 Lindera 原始吞吐为 Rust 系最慢（397ms vs MeCab-IPADIC 103ms vs sudachi.rs 286ms，×100《我是猫》）。okashi 瓶颈在 wrapper 固定开销而非引擎吞吐，且有 `line_token_cache` 兜底，该反证不构成否决，但推翻"性能无敌"表述。
6. 竞争方案 `@nikkei/napi-sudachi@0.12.0`（Apache-2.0，日经维护）：sudachi.rs 原生绑定，直出 Mode C/normalizedForm/readingForm，SudachiDict v20260723（core 68.9MB）。日语质量最优，但仅日语、仓库 1 star、单一机构维护。

## Decision

**采用 `lindera-nodejs` 作为统一 CJK 形态素分析引擎，英语内置轻量 tokenizer，全部收敛在 `packages/jp-nlp` 内；`@nikkei/napi-sudachi` 仅作为日语精度闸门失败时的回退方案。**

要点：

1. 日语初始词典 IPADIC + decompose/normal 由 Phase 0 回归矩阵定案（`可愛い/痛い/押し寄せる/仕込む/騙す` 等回归集为闸门）；精度不达标时按 UniDic → 用户词典 → napi-sudachi 三段回退。
2. Token 映射经词典 schema（`metadata().schema`）定位字段，禁止硬编码；reading 片假名→平假名在映射层完成；索引/显示路径不挂 character filter，保持 surface↔原文对齐（furigana/romaji 生命线）。
3. 词典为外部资产：`data/dicts/`，`scripts/fetch-dicts.mjs` 版本 pin + sha256 校验；按语种懒加载 Tokenizer 实例。
4. 语种路由：含假名→ja（整行）、谚文→ko、纯汉字→zh、拉丁→en；Token 与 `lyric_tokens` 增加 `lang`（schema 变更 → 发布后全量 rebuild）。
5. worker_threads 承载架构保留；`\n` 拼接批量分词弃用（固定开销消失）。
6. 两阶段入库与 `line_token_cache` 先保留，Phase 3 复测后再决定是否简化。

**明确放弃的替代方案：** 现代 sudachi WASM 重打包（仍是胶水层）；Vaporetto（仅日语、无 Node 绑定）；kuroshiro/kuromoji（0.4.0 已淘汰）；mecab-gyp/子进程 MeCab（源码编译/外部依赖，违背 ADR-0005）；UDPipe/spaCy/Stanza（重模型或 Python 依赖）。

## Consequences

**预期优点：**

- 消除每次调用 200–400ms 固定开销与 7s 冷启动；node_modules 减重 ~157MB（sudachi 单文件 164MB 移除）。
- 单一引擎/API/worker 协议覆盖 ja/ko/zh，四语计划只剩英语为纯 JS 实现。
- 中文白送 pinyin（注音显示基础）与 definition（释义扩展点）；用户词典机制承接 ACG 造词。
- 引擎 MIT、词典分发版本 pin 可复现。

**代价与已知缺口：**

- 日语词典质量相对 SudachiDict 降级（IPADIC 2007 年数据，normalized_form 语义缺失），由闸门与回退方案兜底。
- 韩语无 lemma：第一期 ko 搜索仅 surface 匹配，活用还原留待后续规则层。
- 词典需下载管理（~60MB zip 三套），首次安装多一步 fetch。
- CC-CEDICT 为 CC BY-SA 3.0：应用"关于"页需数据署名。
- 新增 native `.node` 依赖：Windows dev 环境沿用 EPERM 文件锁排查路径（glossary）；Electron 42 下 N-API prebuilds 兼容性需 Phase 1 实测确认。

**遗留：** Phase 3 视复测结果简化两阶段入库；ko 活用扩展与 zh 释义面板列入增强 backlog。

## 实施结果（0.8.0，2026-08-06）

1. **Phase 0 闸门通过**（53,443 行真实语料）：lindera-nodejs 0.013ms/call vs sudachi-wasm 423ms/call（32,500×）；批量 0.144ms/行 vs 341ms/行（2,370×）；冷启动 67ms；RSS 347MB vs 680MB。定案 **ipadic + normal 模式**（五词回归全过，decompose 与 normal 输出一致，normal 避免复合词过度拆分）。
2. **用户词典路线纠偏**：计划稿的 `buildUserDictionary` 预编译实测走不通（输出目录语义不符）；官方示例证明 `loadUserDictionary(csvPath, dictionary.metadata())` 可直载 CSV，最终采用直载（更简、零编译产物）。
3. **DB 瓶颈转移**：全量富化 53,421 key，分词仅 ~8s，逐 key DELETE+INSERT 写入 ~55 key/s（全程 ~16 分钟）——符合 ADR-0007 验收，批量化列入 Phase 3。
4. `line_token_cache` key 加 `lindera-v5:` 前缀实现引擎切换自动失效；`lyric_tokens` 加 `lang` 列（含 ALTER 迁移）。
5. 词典 sha256 pin 落地：ipadic f499…45c8 / ko-dic 6988…4df7 / cc-cedict 5d69…acd8（`scripts/fetch-lindera-dicts.mjs`）。
6. 回退闸门未启用：日语回归全绿，`@nikkei/napi-sudachi` 保持备选不引入。

## 修正（0.20.0，2026-09-14）——字段映射补做 schema-driven

上文第 2 条要求「Token 映射经词典 schema（`metadata().schema`）定位字段，禁止硬编码」，但 0.8.0 的实现**并未落实**：`lindera-analyzer.ts` 用的是硬编码常量 `IPADIC_FIELD = { posStart: 0, posEnd: 3, baseForm: 6, reading: 7 }`。在只有 ipadic 参与时它恰好正确，所以一直没暴露。

0.20.0 开放日语分词词典选择（ADR-0020）后该缺口立刻致命：UniDic 的 `reading` 在 details[6]、词典形是 `orthographic_base_form` 在 details[10]，沿用旧常量会把 **base 与 reading 整体互换**（实测 `悲しみ` → base=`カナシミ`、read=`悲しみ`），并静默污染全库。

现已在 `packages/jp-nlp/src/dict-schema.ts` 落实：字段位由 `<dictPath>/metadata.json` 的 `dictionary_schema.fields` 定位，`details[i] === fields[i + 4]`（依据 `Schema.get_custom_fields()` 定义为 "Fields beyond index 3"）。**不从绑定取 schema**——实测 `lindera-nodejs@5.0.1` 的 `Metadata` 不含 schema。

对 `ipadic` 的定位结果与旧常量逐字段一致，因此本次修正对该词典**零行为变化**，并被回归测试锁定。ko/zh 两条链路仍用固定字段位（本次不开放它们的词典切换）。详见 ADR-0020。
