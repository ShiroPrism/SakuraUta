# ADR-0020: 分词词典选择——曲库级配置、schema-driven 字段映射、下载版本随绑定

- 状态：已接受（2026-09-14）

> **修订注记（2026-10-05，0.44.0）**：绑定升级到 `lindera@6.2.0`（npm 改名与产出变化见 ADR-0008 注记）。决策 5「SudachiDict 声明 + 运行时禁用」按预期兑现：绑定 ≥6.0.0 后**自动变为可用、无需改代码**，本轮已实测加载与字段映射。决策 4「下载版本随绑定推导」不变；决策 7 的缓存键保持「前缀 + 词典标识 + 路由」结构，前缀升 `lindera-v9:`（引擎口径变化，非结构变化）。遗留债务「绑定升级是独立任务」已完成；`normalized_form` 作词典形的实测复核结论见 `change-log/0.44.0.md`。词典格式 v2 连带：`dict-install.ts` 的必需文件清单改为 `metadata.json` / `dict.trie` / `dict.valsidx` / `dict.words` / `matrix.mtx`。

## 背景

要让用户自行下载并配置日语分词词典（IPADIC / IPADIC-NEologd / UniDic / SudachiDict），落地时撞上四件互相牵连的事：

1. **字段布局按词典不同**。`Token.details` 是词典 schema 去掉前 4 个结构字段后的投影，而各词典的 schema 不一样。实测（lindera-nodejs 5.0.1）：ipadic 的 `base_form` 在 details[6]、`reading` 在 details[7]；**UniDic 的 `reading` 在 details[6]、词典形是 `orthographic_base_form` 在 details[10]**；SudachiDict 连 `base_form` 都没有，只有 `normalized_form`。
   → 老的 `IPADIC_FIELD = { posStart: 0, posEnd: 3, baseForm: 6, reading: 7 }` 是硬编码的，用在 UniDic 上会把 **base 与 reading 整体互换**（`悲しみ` → base=`カナシミ`、read=`悲しみ`）。而 ADR-0008 早就写明「字段映射经 `metadata().schema` 定位，**禁止硬编码**」——这条从未落实。
2. **词性体系按词典不同**。UniDic / SudachiDict 的 な-形容词是 `形状詞-*`，IPADIC 是 `名詞-形容動詞語幹`。而「实词」口径（`packages/search` 的 `content` 条件、`renderer` 的 `classifyPos`）都只认后者——实测 `綺麗`/`静か`/`大切` 在 UniDic 下**整类漏掉**。
3. **词典版本与引擎绑定绑定**。官方有 `migration_v5_to_v6` 破坏性变更文档；仓库 pin `lindera-nodejs@5.0.1`，而 npm 上该包最新 5.3.0、Rust 已 v6.0.0。取"最新"会下到引擎读不了的词典。
4. **换词典会改变全库派生数据**。`song_lyrics`/`lyric_tokens`/词频统计都随分词口径变化；而 `rebuild` **只清** `lyric_tokens`/`song_lyrics`/`song_state`，**不清** `line_token_cache`。

另有一个上游阻塞：官方预构建资产 `lindera-sudachidict-*.zip` **只随 v6.0.0 发布**（v5.0.x/5.1/5.2/5.3 均无），而 npm `lindera-nodejs` 尚无 6.x。即 SudachiDict 在绑定 5.x 下**无法加载**。

## 决策

### 1. 词典选择是**曲库级配置**，不是界面偏好

- 落 `data/settings.json` 的 `tokenizerDictionary`，**不用 localStorage**：CLI 重建子进程必须读得到（localStorage 对子进程不可达）。
- 拆成**期望值 `ja`** 与**生效值 `effectiveJa`** 两个字段：
  - **重建用期望值**（要建成的目标）；
  - **查询侧（搜索、分词调试）用生效值**（与索引同源）；
  - 重建成功后才把期望值固化为生效值；失败则不动，查询侧继续与旧索引同源。
- 理由：换词典必须付一次全库重建。若查询侧在"选中"的瞬间就切过去，会出现**查询侧 UniDic / 索引侧 IPADIC** 的静默错配——搜索与词频统计都变得没有道理，且不报错；用户"选了但没重建就重启应用"就能稳定复现。界面据此能明确表达「已选 X，索引仍是 Y，需重建」。
- 重建 spawn 时**显式注入** `OKASHI_TOKENIZER_DICT_JA`（期望值）。这是最容易出错的一环：CLI 不读 `data/settings.json`，只靠隐式约定就会出现子进程按默认 ipadic 建库、主进程按新词典查询。注入点覆盖 `rebuild` / `index` / `enrich-tokens` 三处（都会写或读 `line_token_cache`）。
- 优先级规则（`resolveJaDictKind`）单点定义：显式 > 环境变量 > settings > 默认 `ipadic`。

### 2. 字段映射改为 schema-driven，且 schema 从词典目录读

- 字段位由 `<dictPath>/metadata.json` 的 `dictionary_schema.fields` 定位，`details[i] === fields[i + 4]`（依据：官方 `Schema.get_custom_fields()` 定义为 "Fields beyond index 3"）。
- **不从 Node 绑定取 schema**：实测 `lindera-nodejs@5.0.1` 的 `Metadata` 只有 9 个标量 getter 与 `toObject()`，两者都不含 schema，`m.schema()` 不存在。没有别的途径。
- 词典形取值优先级 `base_form` → `orthographic_base_form` → `normalized_form`。
  - **不用 UniDic 的 `lexeme`**：实测 `バッグ` 的 lexeme 是 `バッグ-bag`（含词源后缀），会污染统计与搜索。
- schema 读取失败时**明确报错并降级到兜底 token**，**不静默回退硬编码**：错位的 base/reading 会污染全库，比降级更糟。
- **对 `ipadic` 零行为变化**（实测 schema-driven 得到 `pos=[0,1,2,3]`/`base=6`/`reading=7`，与旧常量完全一致），这是本次改造可以安全落地的前提，且被写成回归测试。
- 本次只改 `ja` 的映射；`ko`/`zh` 的固定字段位**不动**（不开放那两条链路的词典切换，缩小爆炸半径）。

### 3. 词性口径单一来源，**但引擎输出保持原始**

- 实词/语法词的词性集合上提到 `@okashi/core`（`CONTENT_POS_HEADS` 含 `形状詞`、`PARTICLE_POS_HEADS`、`classifyPos`/`posHead`），由**后端统计 SQL**（由常量生成）与**前端分类**共同消费。两处各写一份，就会出现"统计漏词但界面还能显示"的静默不一致。
- **不在引擎侧把 `形状詞` 归一化成 `形容動詞`**：ADR-0019 承诺「调试页直出引擎原始输出」，改写词性会破坏该承诺。把"引擎说了什么"与"它算不算实词"分开，两个目标才能同时成立。
- 加入 `形状詞` 对 IPADIC 口径零影响（IPADIC 不产出该词性）。

### 4. 下载版本随**引擎绑定版本**，且不让用户选

- 版本由 `lindera.version()` 运行时推导，UI 不暴露版本选择。选错版本没有正当收益，只有踩格式错配的风险。
- 只从**官方 GitHub Releases** 取（`https://github.com/lindera/lindera/releases/download/v<ver>/lindera-<id>-<ver>.zip`；tag 带 `v`、资产名不带）。
- 官方**不发布校验值**，sha256 由我们自己采集并 pin 在 catalog；未 pin 的项首次下载后打印哈希供回填。
- **本次不升级 `lindera-nodejs`**（保持 5.0.1）：升绑定会改变全库分词口径、需要独立回归，与本需求混在一个提交里会让"出问题怪谁"无法定位。

### 5. SudachiDict：声明 + 运行时禁用，而不是藏起来

- catalog 里照常声明，标 `minBindingVersion: 6.0.0`；可用性 = `compareSemver(绑定版本, minBindingVersion) >= 0` **运行时计算**。
- UI 显示为禁用并写明「需要 lindera-nodejs ≥ 6.0.0，当前绑定为 5.0.1」。
- 绑定升级后它**自动变为可用，无需改代码**。藏起来会让用户以为功能缺失，静默降级成不可用则更糟。

### 6. 下载器单份实现；`fetch:dicts` 改为 tsx 跑 TS 源码

- 下载/校验/解压/原子落盘全在 `packages/jp-nlp/src/dict-install.ts`，两个消费者共用：桌面主进程（设置页下载按钮）与 `scripts/fetch-lindera-dicts.mts`（`pnpm fetch:dicts`）。两份实现就是 ADR-0011 记录的镜像拷贝债务。
- `fetch:dicts` 从 `node *.mjs` 改为 `tsx *.mts`，import `packages/jp-nlp/src/*` 的 **TS 源码**而非 `dist`。理由：引导顺序是 `pnpm install` → `pnpm fetch:dicts` → 构建，脚本**必须在没有构建产物时可用**；改 import dist 就得先 build，引导顺序会被破坏。
- 失败**不得破坏既有可用词典**：下载与解压都在临时路径上做，校验通过才原子改名；半成品（`.part`/`.stage-*`）一律清理。
- 进度沿用仓库唯一范式（主进程内存态 + renderer 轮询），不引入 SSE/WebSocket/IPC 事件流。
- **不做断点续传**：失败即清半成品可重试；但显示已下载/总字节与百分比，并在开始前校验磁盘空间（NEologd 305MB）。

### 7. `line_token_cache` 键必须带词典标识

- 前缀升 `lindera-v7:` → `lindera-v8:`（映射口径变化），并加入 ja 词典 id：`lindera-v8:<jaDictKind>:<route>:<text>`。
- 必需，非可选：该表不被 `rebuild` 清理，键里不带词典标识的话，换词典后 index 阶段会**命中旧词典写入的真 token** 并当作自己的结果入库。

### 8. 分词调试页提供候选词典试跑，但有三条护栏

- 与 ADR-0019 拒绝 `mode` / 强制语种覆写看似矛盾，实则不同：换词典要付**全库重建**代价（NEologd 305MB 下载 + 全量分词），存在"先评估再决定"的正当需求；而 `mode` 切换没有这个性质。
- 三条护栏：① 只在调试页（零副作用的观察窗口）；② 必须显式标注「预览：X，索引未重建」，并有视觉区隔；③ 零持久化、零写入（不写库、不改选择、不推进曲库版本、不写缓存）。
- 实现上走**一次性进程内分析器**（非共享 worker），与生产链路共用同一套 mapper 与 schema 定位，不为预览另写路径。

## 后果

### 正面

- **ADR-0008 的明文要求终于落地**：字段映射不再硬编码。且因为对 ipadic 的定位结果与旧常量逐字段相同，这次重构**可证零回归**（有测试锁定）。
- 换词典不再可能"静默出错"：错位字段（UniDic 的 base/reading 互换）与漏统计（`形状詞`）两条路径都被堵上，且都有回归测试。
- 「选中 → 重建 → 生效」是个**可见的状态机**，而不是一次隐式跳变；中途重启也不会错配。
- `sudachidict` 的阻塞被显式表达，绑定升级后自动可用。

### 负面 / 需要接受

- **换词典的语义变重了**：它不再是设置页里一个随手可切的开关，而是一次需要重建的曲库级变更。这是正确的代价，但用户需要被教会。
- **`形状詞` 归一化只解决了 な-形容词一类**。UniDic 的名词细分（`名詞-普通名詞-一般`）、`助動詞` 的活用型等与 IPADIC 仍不同，词频统计里展示的 `pos` 字符串会随词典变化。这是"用哪套词典就接受哪套体系"的自然结果，未做全量归一。
- **schema-driven 让启动多了一次文件读取**（每个语种首次加载词典时读 `metadata.json`）。相对 native 词典加载可忽略。
- `fetch:dicts` 现在依赖 `tsx` 可用（根 devDependencies，`pnpm install` 会装）。这是让脚本在无构建产物时可用所付的代价。
- 试跑进程内分析器按词典缓存 2 份，换着试跑不同词典时会短暂驻留两份词典内存。

### 遗留债务 / 已知待验证

- **`sudachidict` 的 `normalized_form` 作为词典形是否合适，需在绑定 ≥6.0.0 后实测复核**。它的 schema 里没有真正的 `base_form`，`dictionary_form_id` 是 ID 不是词形，`normalized_form` 是最接近的代理但不保证等价。
- **绑定升级 5.0.1 → 5.3.0 是独立任务**。附带收益：`ipadic-neologd` 体积从 305MB 降到约 134MB。升级会改变全库分词口径，需要独立回归与一次重建。
- `renderer/utils/tokenDisplay.ts` 的 `SYMBOL_POS_PATTERN` 是**整串精确匹配**，`記号-一般` 这类并不命中（实际靠 surface 判定兜住）。本任务未改该行为，仅记录为已知观察。
- `packages/indexer` 的内置分析器原先用 `new LinderaAnalyzer()`（不带 `dictDir`/`userDictDir`），意味着 `rebuild` 实际上**没有加载 `data/user-dict/ja.csv`**，而 `enrich-tokens` 走 CLI 显式传入会加载——两阶段口径不一致。本任务顺手修正为显式传 `resolveDictPaths()`，因此**换词典前的既有索引在用户词典一词上可能存在口径差异**（种子只有一条 `嗤う`）。
- UniDic 的**分词粒度**与 IPADIC 不同（`関西国際空港` 在 IPADIC 是 1 个 token、UniDic 是 3 个）。这是"换词典即换口径"的预期后果，不是 bug。

## 参考

- `docs/adr/0008-lindera-multilingual-engine.md`——多语言引擎与词典外部资产；本文修正其「禁止硬编码字段映射」未落实之处
- `docs/adr/0007-two-phase-ingestion-batched-tokenize.md`——`line_token_cache` 与两阶段入库
- `docs/adr/0010-song-level-language-override.md`——缓存键含路由结果（本文再叠加词典标识）
- `docs/adr/0011-engineering-audit-baseline.md`——镜像拷贝类债务（下载器单份实现即为此）
- `docs/adr/0013-word-stats-content-words.md`——实词口径（本文让它跨词典成立）
- `docs/adr/0017-lyric-text-ingestion-filter.md`——标点不入库口径；换词典后仍成立
- `docs/adr/0018-library-revision-cache-invalidation.md`——派生数据以曲库版本为归属
- `docs/adr/0019-tokenizer-debug-page.md`——调制页零副作用与「直出原始输出」；本文的试跑护栏与其对齐
- `.trellis/tasks/09-14-lindera-dict-config/`——PRD / 设计 / 执行计划

## 修订注记（2026-12-12）：词典重建完成口径收敛至 enrich 结束

- 词典切换触发全量重建后，阶段一（基础建库）结束仅将 `desired` 提交为 `effective` 并更新查询侧分析器；前台提示改为「基础索引已重建，正在后台分词（播放时已可实时分词）…」，并持续禁用词典切换与重建操作直到后台 `enrich` 完成（涵盖零未命中缓存命中的快速收尾），随后才提示「词典分词已完成，新词典已生效」。
- 未被 `enrich` 覆盖到的歌曲在播放学习面由纯内存读时按需分词即时兜底，消除词典切换后点歌无分词的不一致体验。
