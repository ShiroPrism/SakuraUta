# SakuraUta 术语表 (Glossary)

本术语表定义 SakuraUta 项目中使用的核心术语，供所有 agent 和贡献者参考。

> **两份词汇表的分工**：本表只收**架构 / 实现 / 协作**术语（业务通道、索引族、第二真相…）；
> **领域**术语（歌词句、命中上下文、插曲式暂停、分词词典…）在根目录的 [`CONTEXT.md`](../CONTEXT.md)。
> `CONTEXT.md` 的纪律是「不含实现细节」，所以「业务通道 = 进程内 HTTP」这类实现决策一律写在这里，不要写进 `CONTEXT.md`。

## 架构边界与协作

| 术语 | 定义 |
|------|------|
| **产品名 / 内部技术名（Product Name / Internal Namespace）** | **SakuraUta** 是用户可见产品名：打包 `productName`、安装包与 exe、窗口标题、macOS 菜单、单实例拒绝提示与 userData 目录。**okashi** 是内部技术名：`@okashi/*` workspace 包、`window.okashi`、`OKASHI_*` 环境变量、`okashi` CLI、SQLite/锁/缓存文件名。两者不是待统一的同义词；改产品品牌时不得顺带改内部协议或数据路径文件名。产品版本只由 root 与 `apps/desktop/package.json` 维护，内部 `private` 包不带独立版本。见 ADR-0047。 |
| **业务通道（Business Channel）** | renderer 与 main 之间承载**业务能力**的唯一传输 = 进程内 HTTP（`127.0.0.1:3001`）。判据：一个能力若能用 JSON 请求/响应表达，它就走业务通道，且 renderer 侧只能经 `renderer/utils/apiClient.ts` 发出。基址只有 `renderer/utils/apiBase.ts` 一份，业务 JSON 与媒体 URL 共用。<br>_不是_：IPC（IPC 只承载**原生面**）；也不是「IPC or HTTP 二选一」——那种二选一分支是 ADR-0038 决策 3 明令消除的东西。 |
| **原生面（Native Surface）** | 必须由 Electron 提供、无法用 HTTP 表达的能力，共三类：原生对话框（`pick-*`）、窗口控制（`window-*`）、事件推送（`on*`）。清单是**封闭的**（ADR-0038:36 另含 `get-app-info`），新增须修订 ADR，并由 `pnpm check:architecture` 的白名单断言守住。<br>⚠️ 原生面**只在产品运行环境存在**，浏览器联调模式下天然缺失 —— 这正是它「辅助」而非「产品」的技术表现。 |
| **媒体字节例外** | 唯一不走业务通道 JSON 契约的一类：`<audio>` / `<video>` / `<img>` / CSS 只能吃 URL。当前四处，全部登记在 `apiClient.ts` 头部：`utils/audioUrl.ts`（audio-file）、`utils/mediaUrl.ts`（video-file，Range 流式）、`utils/coverUrl.ts`（cover-file）、`POST /api/tts/speak`（响应体是音频 blob，带 AbortController）。<br>⚠️ **不要为了「统一」把它们塞进 apiClient** —— 那会污染一个纯 JSON 契约的模块；也不要因为没登记就以为它「漏收」。 |
| **索引族（Index Family）** | `index` / `rebuild` / `backfill-durations` / `enrich-tokens` / `import-online` / `reproject` 六条管线（0.41.0 由四条扩为六条；ADR-0050 移除 `download-remote`）。同一时刻至多一个任务在跑；索引完成后的后台阶段是 **（rebuild 时先 `reproject`）→（增量索引时 `backfill`）→ `enrich` 串行链**（各自 fire-and-forget 会互相顶掉）；`rebuild` **只跑 reproject→enrich**，不触发全量音频解码。全部在 worker_thread 内直调 `@okashi/indexer`，桌面端**不得**为此 spawn 子进程（ADR-0038 决策 1）。 |
| **第二真相（Second Truth）** | 同一条**跨进程共享**的规则 / 路径 / 口径存在第二处独立实现。判据不是「代码重复」，而是「改一处忘另一处就会产生分叉」。典型：schema 改名清单、曲库路径解析、词性口径、歌词文字判定、API 基址。<br>_区别于_ 表现层的合理重复（CLI 与桌面端各自的输出格式、各自的 API response 形状）——那不是第二真相。 |
| **收口（Closure）** | 把**已确立**的架构边界执行到底，消灭残留的第二真相 / 第二条传输 / 第二套实现 / 悬空资源，且**不引入新边界、不新增抽象层**。判据：收口结束时门禁更严、豁免更少，而架构概念数量不增加。<br>_不是_：重构（重构会改变结构本身）；也不是「把不够优雅的代码变优雅」——那不构成收口的理由。 |
| **产品运行环境（Product Runtime）** | 应用被实际使用时的运行形态 = **Electron 桌面壳**（main + preload + renderer 三段俱全）。**只有一个**。所有产品行为、验收标准与回归判据都只针对它。<br>_Avoid_：桌面端（那只是它的一种叫法，说不清是不是唯一）；生产环境（那指打包/发布状态，与运行形态是两回事）。 |
| **浏览器联调模式（Browser Dev Mode）** | `pnpm dev:desktop:browser` 起的、**没有 preload 因而没有 `window.okashi`** 的纯 Vite renderer + 同一个 main HTTP 服务。它是**开发辅助环境，不是产品运行目标**。判据：一个能力若只在浏览器联调模式下需要第二条路径，那条路径**不该存在**。<br>最低要求（作为开发工具、而非产品）：页面能加载、控制台无 error。**不逐功能验收**。既有的廉价降级守卫（「当前模式不支持系统目录选择」之类）刻意保留 —— 它们零成本，且让这个环境不至于无声失败。<br>_Avoid_：浏览器版 / Web 版（会被读成第二个产品形态）；降级模式（产品没有这个态）。 |

## NLP / 分词

| 术语 | 定义 |
|------|------|
| **Token** | 分析器输出的形态素单元，包含 `surface`（表层形）、`base`（词典形 / 屈折 lemma）、`pos`（词性；ja 为形态素词性、en 为 Universal POS）、`reading`（注音：ja 平假名 / zh 拼音；en 无）、`lang?`（**token 自身语言** ja/ko/zh/en，ADR-0072）。由 `NlpAnalyzer.analyze()` 返回。 |
| **Reading** | Token 的注音。ja：源自 IPADIC reading（片假名）经映射层转平假名；zh：CC-CEDICT 拼音；ko：ko-dic 읽기（通常等于 surface）。用于 furigana 和 romaji 生成。 |
| **Base form** | Token 的词典形/lemma（原形）。ja：IPADIC `base_form`；zh：CC-CEDICT 简体形（繁→简归一）；ko：无 lemma，取 surface（已知缺口）；en：上下文屈折 lemma（`built→build`、`better→good`、`children→child`），不做派生 stem。用于搜索匹配（如"食べた"→"食べる"）。 |
| **Sudachi**（历史） | 0.4.0–0.7.0 的日语引擎：sudachi.rs 的第三方 WASM wrapper（`sudachi@0.1.5`，上游 2021 停更），164MB 词典内嵌、每次调用 200–400ms 固定开销。**0.8.0 已被 Lindera 替换**（ADR-0008）。 |
| **Mode C**（历史） | sudachi 分词模式 C（数值 2）。0.8.0 起由 Lindera `normal` 模式承接（Phase 0 定案：五词回归全过，decompose 与 normal 输出一致）。 |
| **WASM**（历史） | 0.7.0 及以前 sudachi 的运行形态。0.8.0 起 NLP 引擎为 native N-API 绑定，WASM 退出分词链路（ADR-0008）。 |
| **批量分词**（历史） | ADR-0007 的 `\n` 拼接单次调用技巧，用于摊薄 sudachi-wasm 每次 200–400ms 固定开销。0.8.0 随 sudachi 移除（native 绑定 0.013ms/call，逐行直调即可）。 |
| **Lindera** | SakuraUta 的 CJK NLP 引擎（0.8.0 起，ADR-0008）：Rust 多语言形态素分析器（fork 自 kuromoji-rs，MIT），以词典切换覆盖日（IPADIC / IPADIC-Neologd / UniDic / SudachiDict）、韩（ko-dic）、中（CC-CEDICT / Jieba）；无英语支持。英语自 ADR-0063 起走 `@okashi/nlp` 内的 wink + node-lemmatizer 分析器。 |
| **lindera**（原 lindera-nodejs） | Lindera 官方 Node 绑定（napi-rs，6 平台 prebuilds 含 win32-x64-msvc，与 ADR-0005 的 N-API 路线同构）；npm 包自 v6.0.0 起由 `lindera-nodejs` 改名为 `lindera`（SakuraUta 0.44.0 起 pin 6.2.0，`tokenize` 返回纯数据对象）。SakuraUta 用 `loadDictionary(path)` + `new Tokenizer(dict, mode, userDict?)`；词典不在 npm 包内：开发态由 `pnpm fetch:dicts` 下载，安装版在设置页「分词词典」按需下载（版本随绑定推导 + sha256 pin）。v5 实测 0.013ms/call（sudachi-wasm 423ms）。 |
| **词典资产管线** | `scripts/fetch-lindera-dicts.mts`（开发态）与设置页下载（安装版）共用 `packages/nlp/src/dict-install.ts`：GitHub Releases 下载 zip（缓存在 `data/dicts-cache/`）→ sha256 校验 → 解压到 `data/dicts/lindera-<name>/`。v5.3.0 起词典二进制格式为 v2（`dict.trie` + `dict.valsidx`，无 `dict.da`），v1 旧目录由安装器判为未安装并重新下载。缺失时分析器仍会降级兜底 token；indexer 的 enrich 在写缓存前按可用语言跳过（ADR-0052 / ADR-0057：ja / zh 用选中词典、ko 固定 ko-dic），避免 fallback 被永久缓存。设置页删除本地词典时只删目录与当前绑定版本缓存 zip，不动索引/token/用户词典。 |
| **用户词典** | `data/user-dict/<lang>.csv`（三列 surface,pos,reading，reading 为片假名）经 `loadUserDictionary(csv, 主词典.metadata())` 直载（官方示例用法；`buildUserDictionary` 预编译路线实测弃用）。用于 ACG 造词/流行语整词切分。⚠️ CSV 不支持 `#` 注释行（lindera 解析器 panic）；仓库种子 `ja.csv`（嗤う 等词条）经 .gitignore 白名单随仓库分发。修改后重启 backend 生效，已入库内容需 rebuild。 |
| **Decompose 模式** | Lindera 的复合词拆分模式（penalty 驱动），语义上对标 sudachi Mode C。Phase 0 定案用 normal（回归词输出一致，避免过度拆分）。 |
| **ko-dic** | Lindera 韩语词典（mecab-ko-dic 2.1.1，Apache-2.0，zip 34.8MB / 解压 110MB）。⚠️ 无 lemma/原形字段（官方明示），韩语搜索按 surface 匹配；含 reading/first_pos/last_pos/type(Inflect/Compound/Preanalysis) 字段留作活用扩展。 |
| **CC-CEDICT** | Lindera 中文词典（CC BY-SA 4.0 数据，zip 7.25MB）。schema 含 pinyin/繁体/简体/英文释义：pinyin 作中文 reading，简体字段作 base（繁→简搜索），释义相当于中文 JMDict。分发需在应用内署名数据源。 |
| **Jieba** | Lindera 中文词典（jieba 词频词典 + CC-CEDICT 补充拼音/繁简/释义；mecab-jieba / jieba 为 MIT，内含 CC-CEDICT 数据为 CC BY-SA 4.0；zip 13.8MB）。单级词性，字段含 `part_of_speech` / `chartype` / `pinyin` / `traditional` / `simplified` / `definition`；与 CC-CEDICT 2 选 1，仅用于词汇搜索。 |
| **语种路由** | 分词前置层（0.8.0 落地，ADR-0008，`language.ts`）：每行 NFC 后按 script 判定——含假名→整行 ja（汉字不拆给 zh）、谚文→ko、汉字→zh、拉丁→en。**路由识别四语**；索引覆盖 ja / ko / zh / en（ADR-0057 / ADR-0063 / ADR-0064）：ja / en 服务完整学习与词汇搜索，ko / zh 只写 token 服务词汇搜索。词形学习读路径按 `TOKEN_LEARNING_NLP_LANGUAGES` 过滤，完整学习读路径按 `FULL_LEARNING_NLP_LANGUAGES` 过滤。路由缺省 / 兜底 token 用 `DEFAULT_ROUTE_LANGUAGE`，日语读音 / 罗马音用 `JAPANESE_READING_LANGUAGE`。查询侧同源闸门：`isLikelyJapaneseText` 控制动词变形扩展与 wanakana 归一，谚文输入跳过 toKana。⚠️ 行路由语种与 `Token.lang` 已分离：混排行可同时含 ja/en token；词频统计另用 `isWordStatsWordForLanguage` 作 cohort 防线（ADR-0072）。 |
| **英语分析器（English Analyzer）** | ADR-0063：`@okashi/nlp` 内的 wink-nlp + wink-eng-lite-web-model（tokenizer / UPOS）与 node-lemmatizer（屈折候选）组合。`I'm` 等 wink 未拆开的 clitic 做确定性后处理；`don't` 输出 `do` + `n't`，每个子 token 独立。无英语词典资产。 |
| **词形学习面（Token Learning Surface）** | 当前句的分词、UPOS、lemma 与点击词典能力，当前支持 `ja` / `en`（`TOKEN_LEARNING_NLP_LANGUAGES` / `isTokenLearningNlpLanguage`）。它不等于完整学习能力。 |
| **完整学习面（Full Learning Surface）** | TTS、Anki、词频统计等完整学习能力，当前支持 `ja` / `en`（`FULL_LEARNING_NLP_LANGUAGES` / `isFullLearningNlpLanguage`）。默认路由 / 兜底 token 用 `DEFAULT_ROUTE_LANGUAGE`，日语读音 / 罗马音用 `JAPANESE_READING_LANGUAGE`；不得用单一常量同时表达这些概念。见 ADR-0064。 |
| **索引分词语种（Indexed NLP Language）** | 允许写入 `lyric_tokens` 并参与词汇搜索的语种，当前为 `ja` / `ko` / `zh` / `en`（`INDEXED_NLP_LANGUAGES` / `isIndexedNlpLanguage`）。中韩词元只服务搜索；日语 / 英语词元进入完整学习面与搜索。见 ADR-0057 / ADR-0063 / ADR-0064。 |
| **napi-sudachi** | `@nikkei/napi-sudachi`：日经维护的 sudachi.rs napi-rs 绑定（Apache-2.0），直出 Mode C/normalizedForm/readingForm，配 SudachiDict（core 68.9MB）。调研结论（0.8.0）：仅日语、单一机构维护，作为 Lindera 日语精度闸门失败时的回退备选——**闸门通过，未启用**。 |

## 架构 / 运行时

| 术语 | 定义 |
|------|------|
| **worker_threads** | Node.js 内置的进程级线程 API。SakuraUta 用单 worker 承载分词引擎（0.8.0 起为 Lindera native 绑定），解除主线程阻塞（ADR-0002，ADR-0008）。 |
| **utilityProcess** | Electron 的进程 API。SakuraUta **不使用**——桌面端后端是 Node http server，用 worker_threads 而非 utilityProcess。 |
| **LRU 缓存** | `WorkerAnalyzer` 内部的 1000 条 FIFO LRU 缓存，键为歌词行文本。重复播放同曲时跳过 worker 通信。 |
| **索引任务句柄** | 索引族六类任务（index / rebuild / backfill-durations / enrich-tokens / import-online / reproject）的统一生命期契约：`{ kind, startedAt, progress, cancel(), done }`，族内**同一时刻至多一个**；新任务启动前按「抢占有向」决定先 cancel 在跑的那个（index/rebuild 可抢一切重写类与 light；import-online 可抢 light）。取代「fire-and-forget 子进程 + stdout 标记 + 无句柄」的旧形态。见 ADR-0038 决策 5、ADR-0042 与 ADR-0050。 |
| **用例层** | `main/usecases/*`：承载「业务规则 + 响应整形」的薄层，让 `handlers/*` 退回纯 transport。**刻意只落三处**（`wordStats` 整形 / `libraryRebuild` 编排 / `songDuration` 写入）—— 它是职责边界，不是分层架构，不要再扩成通用 pattern。见 ADR-0038 决策 4。 |

## 数据模型

| 术语 | 定义 |
|------|------|
| **LRC** | `[mm:ss.xx]` 时间戳歌词格式，由 `@okashi/lyric-parser` 的 `parseLrcWithStats` 解析。 |
| **歌词语法分析文件（Lyrics Grammar Analysis Sidecar）** | 用户外部生成、与本地音频 `.lrc` 同目录同 basename 的 `.json`；当前只接受 Schema v2，含规范语法单元、出现位置、精确重复组与语法学习数据，不含逐行译文。SakuraUta 以只读方式消费语义内容；唯一写入例外是源文件时间轴编辑后的时间戳-only 重投影（ADR-0069）。读取时可在内存按 NFC 正文顺序重锚到当前 LRC；时间戳可不同，hash 不再作为唯一显示门槛（ADR-0073）。不进入索引表、不写入数据库、不改写 LRC。仅服务本地音频 LRC，不服务字幕/视频/远程曲目。领域定义见 [`CONTEXT.md`](../CONTEXT.md) §歌词与播放，决策见 ADR-0051 / ADR-0073。 |
| **语法规范单元 / 出现位置（Canonical Grammar Entity / Occurrence）** | v2 中一份 canonical 短语或语义单元可被多个 block occurrence 复用；每个 occurrence 绑定自己的 block 与 Unicode source span。上下文确有变化时必须使用带 reason 的 `semanticOverride`。精确重复组的每个成员都要在相同规范偏移拥有对应 occurrence，缺失即 fail closed。见 ADR-0051。 |
| **语法语义审计（Grammar Semantic Audit）** | 不同 fresh child transcript 对冻结 candidate 的忠实性检查；以已验收 LRC 译文为唯一翻译依据，拒绝无依据扩写。审计报告绑定 candidate hash，grammar/audit proof 绑定各自 artifact hash，finalizer 才可写生产 Sidecar。见 ADR-0051。 |
| **语法分析行身份（Grammar Analysis Line Identity）** | sidecar 对原文行的稳定引用：`songId + timeMs + 同时间戳正文序号 + role + NFC(text)` 的内容派生 ID。不得使用会随 rebuild / 增量索引变化的 `song_lyrics.id`，也不得只用裸时间戳。时间变化时读取端在内存重算 ID 与全部引用（ADR-0073），不要求分发文件与本地时间一致。 |
| **LRC 原文投影哈希（LRC Text Projection Hash）** | sidecar 与生成时 LRC 的精确快路径 / provenance 键，只覆盖正文行的顺序、毫秒时间、正文序号与规范化原文；不覆盖译文、元数据、署名行与绝对路径。hash 相同走 `exact`；不同时读取端按正文内容重锚（`retimed` / `partial`），只有完全无法对齐才 `unmatched`（ADR-0073）。仅译文变化仍保持 hash 与 `ready`。 |
| **lyric_tokens** | SQLite 表，映射每行歌词（`song_lyrics.id`）到其 tokens（`surface`/`reading`/`base_form`/`pos`/`lang`）。索引期写入，查询期只读。ADR-0057 / ADR-0063 / ADR-0064 起承载官方索引分词语种 `ja` / `ko` / `zh` / `en`（中韩仅服务词汇搜索，ja/en 服务完整学习与词形学习）；`lang` 列为 0.8.0 新增（含旧库 ALTER 迁移）。 |
| **song_state** | SQLite 表，跟踪每首歌的文件元数据（`lrc_mtime_ms`/`audio_mtime_ms`/`file_size_bytes`/`duration_sec`）用于增量索引。 |
| **song_lyrics** | SQLite 表，每行一条记录（`song_id`/`timestamp`/`original_text`/`media_kind`/`end_sec`）。**所有语言**的正文行都写 `original_text`；译文行也保留供展示，但零 token。原文搜索直接读这一列（ADR-0054）。 |
| **JMDict** | 日英词典（`data/jmdict-eng-3.6.2.db`），用于释义查询（`lookupGlosses`）。 |

## 歌词时间轴编辑（2026-11-19，ADR-0069）

| 术语 | 定义 |
|------|------|
| **源文件时间轴编辑（Source-file Timeline Editing）** | 在全屏播放面板的「歌词元信息」页签中，对本地音频条目的 `.lrc` 起始时间做持久化校准的动作；分「整体偏移」与「行时间」。在线歌词、视频字幕与视频条目不进入本能力。 |
| **整体偏移（Global Offset）** | 对 LRC 的全部歌词时间戳 token 施加同一增量 Δ；正值 = 时间戳变大 = 歌词更晚出现。已有 `[offset:]` 标签置 0，避免其它播放器二次偏移。 |
| **行时间（Line Time）** | 一个「同时间戳组」的起始时间。行编辑只移动该组的主行与译文，同一磁盘行上的其它时间戳出现位置不动。 |
| **同时间戳组（Same-timestamp Group）** | LRC 中时间戳相同的若干行；第 1 条为正文，其余为译文，歌词元信息面板把它们显示为一个条目。 |
| **点击偏移（Click Offset）** | 现有 `lyricClickOffset`：点击歌词行试听时对 seek 目标的会话内调整，只存在于 renderer 内存，不写源文件。 |
| **段落解析时间轴同步（Grammar Sidecar Retiming）** | 源文件时间轴编辑保存时，对生产 sidecar 做的时间戳-only 确定性重投影：更新行时间、重算行 ID 与全部引用、按成员行最小/最大重算块起止、更新投影哈希；语义字段不动。块内时间倒序也允许。仅在 sidecar 覆盖当前完整正文行时写回；partial / 未覆盖额外行保留旧 JSON，由读取端按正文重锚（ADR-0073）。 |
| **源文件保存指纹（Source Save Fingerprint）** | 加载 LRC 时记录的 `mtime + size + sha256`。保存前重新计算，任一不一致即拒绝覆盖，避免外部编辑器改动被静默覆盖。 |

## 显示 / 转换

| 术语 | 定义 |
|------|------|
| **Furigana** | 汉字上方注音的 ruby 标注。由 `buildFuriganaHtml` 生成 `<ruby>` HTML。 |
| **Romaji** | 日文罗马字（拉丁字母转写）。**有两条刻意不同源的分段口径**（ADR-0033）：**按假名单位**（per-kana-unit，`formatKanaAsSpacedRomaji`）服务**滚动歌词**的罗马音行，`心配して` → `shi n pa i shi te`；**按分词**（per-token，`buildPerTokenRomajiText`）服务**分词面板**的句级串，`心配して` → `shinpai shi te`。两者都是**读时计算**（`lyric_tokens` 没有 romaji 列），改口径不需要重建索引。 |
| **DisplayToken** | `{ surface: string; reading?: string }`——furigana/romaji 显示所需的最小 token 结构。 |

## 索引 / 搜索

| 术语 | 定义 |
|------|------|
| **增量索引** | `index()` 方法：stat 文件 → mtime diff → 仅处理变更歌曲。未变歌曲保留 DB 数据。媒体库目录保存（新增 / 删除 / 角色变化）默认走这条链路；`duration_sec` / `first_seen_at` 对未变音频保留。见 ADR-0068。 |
| **全量重建** | `rebuild()` 方法：清空 `song_lyrics` / `lyric_tokens` / `song_state` / `song_subtitles` → 重新写入所有歌曲（`line_token_cache` 与用户数据表保留）。两阶段入库后不在入库期跑分词引擎（ADR-0007）。它退出媒体库日常保存，只在词典页底部的重建入口显式触发（词典切换、解析口径升级、schema 回填、索引修复）。见 ADR-0068。 |
| **保存并索引** | 媒体库页唯一保存动作：保存扫描根 / WebDAV 根后启动 `index()`，不重建全库。索引运行中允许再次保存并合并排队；词典待生效时只保存路径、延后索引。 |
| **索引维护（Index Maintenance）** | 分词词典页卡片底部的低强调维护入口：以上分隔线隔开，提供「重建整个曲库索引」；词典待生效时顶部待重建横幅承载唯一「应用词典并重建索引」动作，footer 不再重复按钮。它是全量重建的唯一常规 UI 入口，不与媒体库保存并列。 |
| **两阶段入库** | ADR-0007 策略：阶段一（入库，秒级）写原文 + 兜底/缓存 token，零分词；阶段二（后台 `enrichTokens`）把未缓存行文本分词、写穿缓存并替换兜底 token。桌面端在 rebuild/index 完成后于 **worker_thread 内**串行跑 `backfill-durations → enrich-tokens`（ADR-0038 决策 1：**不再派生子进程**，桌面端不得 spawn CLI）。 |
| **富化 (enrich)** | `enrichTokens()`：两阶段入库的第二阶段。只处理 `line_token_cache` 未命中的行文本，可安全重复调用（中断后可续）。CLI 命令 `okashi enrich-tokens`。0.8.0 实测瓶颈为逐 key DB 写入（~55 key/s，5.4 万 key ≈ 16 分钟）；0.17.2 根因修复——瓶颈实为逐 key 对 `song_lyrics.original_text` 的两次**无索引全表扫描**（DELETE 子查询 + SELECT），改为富化开始时一次全量读取构建 `original_text → lyric_ids` 内存映射 + 按 PK 前缀删除，实测 ~650 key/s（**≈11×**，含进程/词典启动开销的端到端值）。行集为快照语义：富化中途并发入库的新行由下一轮兜底。 |
| **line_token_cache** | SQLite 表：行文本（引擎前缀+路由结果+trim+NFC 为 key）→ token JSON 的持久缓存。内容寻址、跨 rebuild 复用（ADR-0007）。0.8.0 起 key 前缀 `lindera-v5:`；0.9.2 起 `lindera-v6:<route>:`——路由随歌曲主语种变化（ADR-0010），内容寻址必须带路由；0.17.1 起 `lindera-v7:`——未知词保留 unk.def 真实词性（ADR-0008 映射口径变化）；0.20.0 起 `lindera-v8:<词典 id>:<route>:<text>`（ADR-0020）；0.44.0 起 `lindera-v9:`——引擎升级 6.2.0（未知词长度梯默认开启，OOV 连续段可合并为多字词）；ADR-0072 起再加 `v10-mixed:`，并把英语分析器 engine id 纳入非 en 行 key。ADR-0057 起 ja / zh / ko 按各自选中的词典 id 构造 key（ko 固定 `ko-dic`）；ADR-0063 起 en 使用独立 `wink-en-v1`。 |
| **兜底 token** | `tokenizeFallback` 产物：整 chunk 一个 token、`pos="unknown"`、无 reading。入库期占位使原文可搜，前端/释义可凭 pos 识别；富化后替换为真实 token。0.17.1 起与"未知词 token"区分：lindera 未知词（isUnknown）保留 unk.def 真实词性（嗤→名詞-一般、カワイイ→名詞-固有名詞-組織），不再压成 unknown——此前真实生僻字词会从分词面板/注音/搜索整体消失。 |
| **回填** | `backfillDurations()` 方法：为 `duration_sec = 0` 的歌曲后台解析音频时长并写回 DB（ADR-004）。 |
| **动词变形扩展** | `expandJapaneseVerbForms`：将搜索词扩展为各种变形（て形、た形、可能形等），扩大召回。 |
| **读音候选扩展** | `expandReadingCandidates` / `expandKanaVariants`（0.17.1 落地，nlp）：查询侧把 ja 实词 token 的 reading（平假名）及其片假名形加入候选，配合 `searchAny` 的 `base_form OR reading` 列匹配，实现跨形召回（可愛い ↔ かわいい ↔ カワイイ）。纯查询侧、无需 rebuild 即生效；同音异词噪声由相关性排序压底。取代 0.14 前被 845c71c 重构误删的 JMdict 候选扩展（jmdict.db 已被 ADR-0015 词典库取代，未恢复）。 |
| **双路召回** | 查询层策略（0.9.0 落地，ADR-0009）：含汉字的查询同时走路由引擎与 ja（IPADIC）两路分析，候选取并集后 `base_form IN` 匹配。修复"日语汉字查询被识别成中文"（纯汉字无假名线索 → detectLanguage 判 zh → base 被简体化）。查询侧不受索引侧路由覆写影响（ADR-0010）。 |
| **汉字变体扩展** | `expandKanjiVariants`（0.9.0 落地，ADR-0009）：新字体↔旧字体（文化庁常用漢字表 362 对）与简体↔繁体（CC-CEDICT 源文本派生 3.5k 单字 + 35.6k 词对）两张静态 JSON 表（存于仓库根 `assets/kanji-variants/`）的对称闭包（深度 2，可达 铁→鐵→鉄），使跨输入法互搜成立。只作用于查询候选，不改索引。数据由 `scripts/build-kanji-map.mjs` 再生。约定：`data/` 只放动态生成物（gitignore），静态资产放根目录 `assets/`。 |
| **analyzeForSearch** | nlp 查询专用分析入口（0.9.0 落地，ADR-0009）：返回 `{ routed, jaPath }` 双路结果，供 CLI/桌面端构造候选；区别于索引侧 `analyze`（单路由）。worker 协议同名请求。 |
| **搜索相关性排序** | `searchAny` 排序（0.62.0 起）：形态优先级降序——`4`=某 token 的 `surface` 恰等于查询词（原文就是「壊す」）、`3`=原文包含查询串但被拆词、`2`=查询词根对应的词典形（`surface === base`）、`1`=同一词根的其它活用、`0`=仅读音/变体命中。查询调用方通过 `primaryBaseForms` 传入 analyzed content tokens / 英语分析 token 的词典形（desktop/CLI 共用 `collectPrimaryBaseForms`），用于区分「词典形」与「其它活用」。同优先级内按命中去重查询词数、命中 token 数、songId/time 稳定排序。ADR-0057 / ADR-0063 起 WHERE 匹配所有索引分词语种（`ja` / `ko` / `zh` / `en`）；词频统计按 `lang` 参数独立统计。 |
| **原文搜索（Raw Text Search）** | `searchRaw(query)`（0.62.0，ADR-0054）：直接对 `song_lyrics.original_text` 做字面连续子串匹配，覆盖所有语言与字幕正文；不依赖分析器 / 分词词典 / 语种检测，不调用 `buildSearchCandidates()`，不写 token。`instr(lower(...), lower(?))` 使 ASCII 大小写不敏感；`%` / `_` 是普通字符；查询 `trim()`，空查询返回空；不做 WanaKana / 罗马音 / NFC/NFD 归一化。只命中正文行（复用 `classifyStoredLyricLines()` 排除译文）。 |
| **原文命中范围（Raw Match Range）** | 原文搜索命中在 `original_text` 中的字面范围 `{ start, end }`，偏移为 JS UTF-16 code unit（不是 SQLite `instr()` 的码点位置）。主进程计算全部非重叠出现位置；renderer 只按范围切片高亮。词汇命中不带该字段。见 ADR-0054。 |
| **歌曲主语种** | `detectSongPrimaryLanguage`（0.9.2 落地，ADR-0010）：含假名行占非空行比例 ≥ 0.3 → `"ja"`，否则 `null`。索引侧（入库/富化）对整首歌调用一次，结果经 `LanguageContext.songPrimary` 传入行级路由。查询侧不用。 |
| **路由覆写** | `detectLanguage(text, context)`（0.9.2 落地，ADR-0010）：`songPrimary === "ja"` 时含汉字且无假名/谚文的行由 zh 覆写为 ja（金輪際 / 一生懸命不再拆给 zh、注音不再出拼音）。假名/谚文/拉丁行与非日语歌曲不受影响。取代 ADR-0009"行级路由不改"的观测结论。 |

## 词性口径与展示分类

以下术语由词性语义色板（0.66.0）引入。

| 术语 | 定义 |
|------|------|
| **词性粗类（PosClass）** | `packages/core/src/pos-taxonomy.ts` 的三分类 `content / particle / other`，由 `classifyPos` 从词性首段派生；服务 `isContentPos` 与既有展示判定。不承载颜色。 |
| **词性展示分类（PosCategory）** | 展示层 5+中性色组 `noun / verb / adjective / modifier / function / other`，由 `posCategory` 从原始词性串派生；只决定词性标签/徽标颜色，不改 `Token.pos`、统计 SQL 与召回。IPADIC 的 `名詞-形容動詞語幹`（含 `名詞-非自立-形容動詞語幹`）归 `adjective`，`名詞-接尾` / `接頭詞` / `接頭辞` / `接尾辞` 归 `other`；`連体詞` 归 `modifier`。英语 UPOS 按 `NOUN/PROPN/PRON/NUM`、`VERB`、`ADJ`、`ADV`、功能词、其余分别映射到同一色组。 |
| **词性语义色板** | `--ok-pos-*` 的 5 个色相 + 中性色；暗/亮两套值；只挂在词性标签/徽标上，词形统一 `text-primary`。徽标背景由文字色 8% 与 `surface-2` 实底混色（锚定 surface-2，避免 hover 改变对比度）；10–11px 文字对实际背景 ≥4.5:1。`other` 用独立中性 `#9a9aa3`（暗）/ `#5f5f69`（亮），不跟随 `text-muted`。不注册到 `@theme inline`，避免与 Tailwind 内置字号档位撞名。 |
| **词性着色（POS coloring）** | 词性展示分类的颜色映射。不是独立开关：进入分词/词性展示即生效；没有逐类自定义、8+1 或完整词性色。 |

## 词频统计

以下术语由词频统计功能（0.12.0，ADR-0013）引入。

| 术语 | 定义 |
|------|------|
| **词频统计（word stats）** | 按词典形（`base_form`）聚合歌词 token 得到的用词统计，端点 `POST /api/word-stats`，查询实现 `SqliteSearchService.wordStats`。`lang` 选择日语或英语，缺省日语；英语隐藏读音 / 罗马音。每条结果同时有 `songCount`（包含该词形的去重歌曲数）与 `tokenCount`（出现次数）；汇总为 `totalSongs` / `totalCount` / `totalWords` / `matchedWords`（ADR-0071）。排除 `pos = 'unknown'`（兜底 token）、空 `base_form`，以及一切非歌词文字 token（歌词文字判定，0.17.3 / ADR-0017——标点/符号/空格在任何口径下都不计入）。多读音/多词性取众数展示。查询由长驻只读 worker 执行：曲库范围读 `word_stats_library` + `word_stats_totals`，播放队列/当前歌曲读 `word_stats_by_song`；派生表由索引族在 token 变更后重建。结果按 500 条分页返回（`limit` / `offset` / `hasMore`），renderer 缓存以曲库版本 + 查询签名归属（0.17.4 / ADR-0018）。**统计词语言 cohort** 另由 `isWordStatsWordForLanguage` 判定：日语榜不含纯拉丁词，英语榜不含日/韩文字；Token 级混合语种（ADR-0072）使混排行英文词按其自身 `lang='en'` 进入英语榜。 |
| **实词口径** | 词频统计默认口径。日语：`pos LIKE '名詞%' / '動詞%' / '形容詞%' / '副詞%'` 白名单；英语：`NOUN / PROPN / VERB / ADJ / ADV`，默认排除 `PRON` / `NUM`。外加歌词文字判定兜底。与 core 的 `isRecallContentPos`（排除式：只排 助詞/助動詞/記号，搜索**召回**口径；0.38.0 由桌面端本地拷贝原样搬入 core，此前叫 `searchEngine.ts` 的 `isContentTokenPos`）互为镜像但定义独立，**不得合并**——合并会静默改变召回（ADR-0039 决策 6）。 |
| **统计范围（scope）** | `library` = 整个曲库；`playlist` = 当前播放队列的歌曲集合（渲染进程活动队列 entries 去重 songIds 传参，hits/tracks 双模式同口径，ADR-0049）；`media` = 当前歌曲的单一 `songId`（身份取 `currentMediaSongId`，音频优先、视频兜底，0.55.0）。注意：`playlist` 的界面文案是「当前播放队列」，非歌单；`media` 的界面文案是「当前歌曲」，也不等于 `/api/song-stats`（那是文件属性端点）。 |
| **首字筛选（initial filter）** | 词频统计中按读音首字（日语）或词典形首字母（英语）筛选词表。日语用 46 个基本假名，片假名归一为平假名，浊音/半浊音/小写假名归入基本假名（が→か、ぱ→は、ゃ→や、っ→つ、ゔ→う），非假名归 `other`；英语只做 A-Z、大小写不敏感，不提供 `#`。首字参与顶部汇总与占比分母；切换语言重置首字。它不是 ADR-0048 的「按读音浏览」模式。归一函数 `normalizeWordStatsInitial` 在 `@okashi/core`。 |
| **单次词（single-only word）** | 当前统计范围内 `tokenCount = 1` 的单词。只筛列表行，不改变顶部汇总与占比分母；开启后所有行计数为 1，最终排序退化为词形升序。它不等于 `songCount = 1`（只出现在一首歌里但可能重复多次）。`singleOnly` 查询参数与 `matchedWords` 响应字段见 ADR-0071。 |
| **统计词语言归属（Word Stats Language Membership）** | 决定一个 `base_form` 是否属于日语/英语词频榜的统计 cohort 规则，由 `@okashi/core` 的 `isWordStatsWordForLanguage` 单一实现。日语要含假名/汉字，纯数字保留；英语要含拉丁字母且不含日/韩文字。它不是歌词文字判定，也不是 `Token.lang` 本身；ADR-0072 起 token 语言已按词元自身语言写入 `lyric_tokens.lang`，本谓词只作为派生表构建防线。 |
| **匹配词数（matchedWords）** | `/api/word-stats` 在全部筛选（含 `singleOnly`）之后的结果词数，用于 `hasMore` 与底部「已显示 X / N」。它不同于 `totalWords`：后者是顶部汇总与占比分母的词数，忽略 `singleOnly`（ADR-0071）。 |
| **歌词文字判定** | `isLyricToken`（0.17.3 落地，ADR-0017，`@okashi/core`）：两步合取——① 词性非记号类（IPADIC `記号-*`/`補助記号-*`/`空白-*`、英语 UPOS `PUNCT`/`SYM` 与旧 `symbol`、ko-dic `SY`/`SF`/`SE`/`SSO`/`SSC`/`SP`）；② 词典形去掉长音符与叠字符后仍含至少一个 Unicode `L`/`N` 字符（语言无关）。入库（indexer 两阶段写库前）与统计（`wordStats` 归并前）共用同一函数。纯词性黑名单不足以挡下 Lindera 给 ASCII 符号串的 unk.def 兜底词性 `名詞-サ変接続`（实测「(」曾居实词榜第 2、2864 次）。 |
| **署名行判定** | `isCreditLine`（0.17.3 落地，ADR-0017，`@okashi/lyric-parser`）：行首「词/曲/编曲/作词/作曲/演唱/Lyrics by/Composed by 等 + 冒号或 by」窄形态。`parseLrcWithStats` 命中即整行排除并计入 `creditLineCount`（实测真实库 77,311 行命中 2,880 行 / 覆盖 1,231 首歌，无误伤、无歌曲变空）。 |
| **标题行判定** | `parseLrcWithStats` 排除首部 ≤2.5s、含明确破折号、且匹配 `songId` 标题/艺人一侧的「标题 - 艺人」行，并计入 `titleLineCount`；只在仍有其他正文行时生效。见 ADR-0017 的 2026-11-20 补充。 |

## 曲库版本与缓存失效

以下术语由 0.17.4 引入（ADR-0018），用于描述"查询参数没变但曲库换了"这一类陈旧数据的治理。

| 术语 | 定义 |
|------|------|
| **曲库版本（library revision）** | 主进程会话内单调递增计数（`main/services/libraryEvents.ts`），`emitLibraryUpdated(reason)` 每次自增并广播 `{revision, reason}`；`reason ∈ {index, rebuild, enrich, backfill-durations, metadata}` 仅供排查，判定只看版本是否前进。进程重启归零无碍：renderer 缓存同为会话级。 |
| **曲库变更事件** | 主进程 → renderer 的单向广播：`libraryEvents` → IPC `library-index-updated`（带 `{revision, reason}` 载荷）→ `preload.onLibraryUpdated`。原用于刷新歌曲列表（ADR-0016），0.17.4 起同时承载派生缓存作废信号；`enrich-tokens` 完成事件为本版补齐（此前 phase 2 完成后静默）。 |
| **曲库版本探测** | 进入派生数据页面前的主动对版本：事件推送 `onLibraryUpdated`（原生面）+ HTTP `GET /api/library-revision`（业务通道，两种运行环境同源），实现 `useLibraryRevision.syncCorpusRevision`。事件可能丢失（窗口未就绪等），探测保证"回到页面时版本一定对过"。（ⓘ 0.38.0 更正：本条曾写「IPC `library-revision`（桌面端）或 HTTP（浏览器模式）」——IPC 那条路已随 0.37.0 C3 删除，且「HTTP = 浏览器模式专用」的二分已被 ADR-0038 决策 3 否定。） |
| **派生缓存失效（corpus invalidation）** | renderer 侧规则：缓存条目记录取数时的曲库版本，命中条件为「签名相同 **且** 版本相同」；版本前进经 `onCorpusChanged` 广播，各 composable 就地作废（`useWordStats` / `useTokenization` / `useLyricsMetadata` / `useSongLyrics`）。拉取期间版本再次前进则丢弃响应（不入缓存、不上屏）；`useLyricsMetadata` 还会清空 loading/error，`useSongLyrics` 会清空歌词行与在途请求，二者都自动重取当前 `primarySongId`。 |
| **songId 串味** | `tokensCache` 一类以 `songId:time` 为键的缓存的固有风险：songId 是相对扫描根的路径（`scanner.normalizeSongId`），换库后同一 songId 可能指向另一首歌，复用即把上一库的歌词行贴到新库的歌上。由曲库版本失效消除。 |

## 外部歌单导入

以下术语由外部歌单导入（0.40.0，ADR-0041）引入。

| 术语 | 定义 |
|------|------|
| **导入任务（Import Task）** | main 进程内承载一次歌单导入的长任务（单飞、带进度与取消），形态对标词典下载与 TTS 模型安装；**不属于索引族** —— 不走 `indexTaskRunner`、不占索引库写锁，完成后触发一次增量索引。⚠️ 该形态仅指**落盘导入**；「仅保存在线」模式走索引族任务 `import-online`（见下节）。 |
| **导入 Provider 层（Import Provider Layer）** | 外部音乐平台能力的唯一实现位置（`packages/music-import`）：歌单解析、取源、换源、歌词（含 LRCLIB）、下载与落盘，以及 0.41.0 起的**播放直链解析与封面解析**（运行时、经 main 代理暴露）。判据：`@meting/core` 只允许出现在该包（`import-provider-single-implementation` 门禁），renderer 不得出现外部平台域名（`renderer-no-external-music-domains` 门禁）；两者都在 `pnpm check:architecture` 的 `GATES` 里。 |
| **落盘导入（Landing Import）** | 把远程曲目的音频字节与歌词写成本地文件的导入形态 —— 产物是普通媒体条目，随后完全由既有扫描 / 索引 / 播放链路接管。与旧分支 `listen1_back_end` 的「临时在线播放」相对，两者不是同一种能力（ADR-0041）。 |

## 在线歌单与远程曲目（0.41.0，ADR-0042）

以下术语由 0.41.0 的「在线为常态、下载为可选」定位引入（ADR-0042；其中两条反转 ADR-0041 的留白）。

| 术语 | 定义 |
|------|------|
| **在线导入任务（import-online）** | 索引族第五类任务（worker 内）：直调 `@okashi/music-import` 拉取歌单、逐曲解析取源与歌词，经 `@okashi/indexer` **逐曲写 `remote_tracks`**（**投影不逐曲做** —— 由结束后的后台收敛链统一补，见下条）；取消 = `worker.terminate()`，**已落库的逐曲进度保留**，重跑 = 续传。与 main 侧「落盘导入」是两个身份（后者不写索引库）。 |
| **远程曲目投影（Remote Projection）** | `song_lyrics` / `lyric_tokens` 中 songId 前缀为 `remote:` 的行集：它是 `remote_tracks.lyric_lrc` 的**派生投影**（可幂等再生），不是独立数据源。rebuild 清空后由**收敛式重投影**补回；历史已本地化（`local_song_id` 非空）的曲目保持投影退役（显式删除，避免同一首歌双身份命中；退役曲目也不得被重投影复活）。产品不再产生新的本地化关联（ADR-0050）。 |
| **重投影（Reproject）** | **收敛式**：只补「有权威歌词、未本地化、缺投影」的曲目，无缺空转（幂等）。**每条收尾链**（index / rebuild / import / 启动收敛）都先于 enrich 跑它 —— 被抢占或应用关闭中断后，由下一轮链或启动收敛自愈（ADR-0042 决策 7 的 2026-10-05 修订注记）。 |
| **后台收敛链（Background Convergence Chain）** | 索引 / 重建 / 导入结束与**应用启动**时排队的串行链：**reproject（收敛）→ [backfill] → enrich**。单飞合并（连续触发只保留最后一轮目标）、族内互斥由 `indexTaskRunner` 保证；运行状态（当前步 / 最近错误）进 `/api/settings` 的 `backgroundPhase` 字段（失败不静默）。backfill 只在增量索引路径参与（rebuild 与启动收敛不触发全量音频解码）。 |
| **播放直链解析（Playback Resolution）** | main 侧运行时解析播放直链：进程内 TTL 缓存 + 同曲单飞去重 + 上游失效重解析一次；**URL 不持久化**。实现只在 `remotePlaybackService`；`@meting/core` 仍只在 music-import（解析经其客户端接口调用）。 |
| **导入期受限标记（`remote_tracks.playable`）** | 导入时平台是否向匿名态提供完整音源的记录；`false` 只表示平台受限（VIP / 付费 / 版权），**不是播放期绝对不可播判据**。点击后仍由运行时取源（登录态 / gdstudio / 换源）裁决，失败才显式报错。 |
| **远程音频缓存（Remote Audio Cache）** | （批 2）独立后台抓取到 `data/cache/remote-audio/` 的音频副本：稳定 key（`sha1(songId)`）、`.part` → rename、并发 2、in-flight 去重、启动清孤儿、2 GB LRU、pin 保护在播曲目。**不是曲库**（无 `.lrc` 不满足入库配对；目录在扫描根外）；与「远程曲目投影」生命周期完全分离。 |
| **下载为本地（download-remote，已退出）** | 历史上曾是索引族第七类任务：把远程曲目的音频与歌词落盘为曲库目录下的普通文件，写 `local_song_id` 并退役远程投影。**ADR-0050（2026-10-23）已移除该产品能力与后端入口**；`local_song_id` 列仅作为历史兼容守卫保留，不再产生新值。 |

## 网易云账号连接（0.48.0，ADR-0045）

以下术语由「可选连接网易云账号」引入（只做网易云 / 只读 / 用户自有账号；外部平台凭据维持不做）。

| 术语 | 定义 |
|------|------|
| **账号连接（Account Connection）** | 用户可选接入**自己**网易云账号的能力：扫码登录 + 会话持久化 + 登录态取源 + 个人歌单。登录入口在在线歌单页的「网易云账号」弹窗，个人歌单入口在「添加在线歌单」弹窗；纯增量开关——未连接时匿名链路逐字不变。领域定义见 [`CONTEXT.md`](../CONTEXT.md) §在线歌单与导入。 |
| **登录态通道（`netease-session`）** | 取源链**最前段**的解析通道（`SourceChannel` 第三值）：用账号 cookie 解析直链；会员曲可得完整音源，非会员仍返回 30 秒试听片段 ⇒ **必须过完整性闸门**（`completeness.ts`：`freeTrialInfo` 优先 + 字节/时长指纹，单一实现）。播放沿用 `remote_tracks.source_channel` 落库值；永久下载已退出（ADR-0050）。 |
| **会话存储（netease-session.bin）** | `data/` 下 `safeStorage` **加密**的会话文件（cookie + 展示资料）；加密不可用**不降级明文**（会话仅本次运行，UI 明示 `storage: 'memory'`）。凭据只进 Main，HTTP 响应/日志均不含 cookie。唯一放宽 = `workerData` 内存传递（import-online 的取源在 worker 内，ADR-0045 显式记录）。 |
| **扫码登录四态** | `login/qrcode/client/login` 的 800 已过期 / 801 待扫码 / 802 已扫码待确认 / 803 已确认（响应 set-cookie 携带登录凭据）。轮询由 renderer 驱动、关面板即停；803 后以 `w/nuser/account/get` 读资料（`anonimous` 壳 = 未登录）。 |
| **账号歌单导入（account import）** | 账号歌单/「我喜欢的音乐」进入在线歌单体系的动作：复用 `import-online` 任务（`liked` 在 worker 内按 `likedIds + songDetails` 构造合成歌单）；已导入项走既有**同步**端点（歌词只补缺）。「我喜欢的音乐」用合成 id `likelist:<uid>`（uid 持久化，换号显式拒绝）。零新表零迁移。 |

## LRC 外链音源（0.83.0，ADR-0077）

以下术语由「LRC 绑定 YouTube 外链音源」引入：

| 术语 | 定义 |
|------|------|
| **外链音源曲目（Linked-Source Track）** | 在 `song_state` 中登记、由 `lyricsDirs` 下带 `[yt:...]` / `[youtube:...]` 标签的 `.lrc` 驱动入库的音频曲目：`source_id = 'external:youtube'`、`media_path = 'youtube:<11位videoId>'`。保留普通本地曲库的目录归属、ADR-0069 源文件时间轴编辑与 ADR-0051/0073 语法 sidecar v2；同歌曲名在本地已有音频文件时本地优先，互转原位更新而不产生双份记录。 |
| **音源声明（Media Source Tag）** | `.lrc` 首部非时间轴元数据标签 `[yt:<id或链接>]`（权威）与 `[youtube:<id或链接>]`（别名，大小写不敏感）。经 `normalizeYoutubeVideoId` 归一化为 11 位 `videoId`（剥离 `&list=` / `&t=` / `&si=` 等分享参数），首条有效声明胜出；仅含无效值时按孤立 `.lrc` 跳过并记 warn。时间轴编辑器保存偏移/文本时原样保留非时间轴标签。 |
| **YouTube 沙箱取流（YouTube Sandbox Streaming）** | 不依赖外部 `yt-dlp` 与 AGPL-3.0 代码的纯 JS 游客态取流方案：主进程通过 `youtubei.js` + `bgutils-js` + `googlevideo` 解析纯音频流（`itag 251` > 高码率 Opus > `itag 140` > 其他纯音频，优先原声/默认轨），将播放器签名解密与 BotGuard PO Token 生成隔离在无 Node、禁用外网权限的隐藏 Electron sandbox `BrowserWindow` 中执行；音频缓存于 `data/cache/remote-audio/`（key 为 `${songId}::yt:${videoId}`，2 GB LRU 与在播 pin 保护），封面缩略图缓存于 `covers/`。受登录态校验 / 地区限制 / 风控拦截时返回显式中文 `RemoteMediaError`（403/404/502/503）。 |

## 构建 / 工具链

| 术语 | 定义 |
|------|------|
| **electron-vite** | 基于 Vite 的 Electron 构建编排工具，统一管理 main / preload / renderer 三段。SakuraUta 的桌面端构建入口（`electron.vite.config.ts`），产物输出到 `out/`（ADR-0006）。 |
| **ABI** | Node 原生模块的二进制接口版本（`process.versions.modules`）。系统 Node 24.x 为 137，Electron 42.8.0 为 146（内嵌 V8 更新）。ABI 不匹配的原生模块无法互相加载（ADR-0005）。 |
| **N-API** | Node-API，跨 ABI 稳定的原生模块接口。better-sqlite3 13.x 基于 N-API 随包内置 `prebuilds/`，Node 与 Electron 通用，无需 electron-rebuild（ADR-0005）。 |
| **EPERM / 文件锁** | Windows 下被进程加载的 `.node`（DLL）允许改名但禁止删除，`unlink` 报 `EPERM`。排查方式：PowerShell 枚举各进程 Modules 中落在仓库 `node_modules` 内的文件（ADR-0005）。 |
| **out/** | electron-vite 产物目录：`out/main`（main.js + main-dev.js）、`out/preload`（preload.cjs）、`out/renderer`。取代旧的 `dist/`。 |
| **ELECTRON_RENDERER_URL** | electron-vite dev 注入的环境变量，指向 renderer dev server。main.ts 据此判定 dev 模式并加载页面。 |
| **LF 规范（LF canonical）** | 仓库文本文件的唯一换行符：Git 索引与 Windows 工作区都是 LF。`.gitattributes` 的 `* text=auto eol=lf` 是硬约束，`.editorconfig` 与 Prettier 负责编辑器 / 格式化器跟随。例外：未来 `.bat` / `.cmd` 用 CRLF，grammar repetition fixture 用 `-text` 保字节（ADR-0074）。 |
| **本地门禁（Local Gate）** | 由 `.husky` 在 commit / push 前执行的检查：`pre-commit` 只对 staged 文件跑 lint-staged，`pre-push` 跑 `pnpm check`（lint + format:check + typecheck + check:architecture + check:app-icons + check:agents-budget）。与远程 CI 区分：可被 `--no-verify` 绕过；本仓库私有 / 个人项目暂不启用远程 CI（ADR-0074）。 |

## 工程审计（2026-08-08）

以下术语来自 2026-08-08 工程健康审计（ADR-0011），用于统一描述已确认的结构性债务。

| 术语 | 定义 |
|------|------|
| **双数据通道** | ⚠️ **历史词条，描述的缺陷已清偿**（0.37.0 C3 + 0.38.0 收口）。原状况：renderer 同时经 preload/IPC 与直连 HTTP :3001 两条路径访问数据层，contextIsolation 的安全投资因 HTTP 旁路未兑现；ADR-0011 决议只保留一条通道（媒体流例外）。<br>**→ 2026-09-29**：决议细化为 **HTTP-first**（媒体字节为唯一例外；IPC 只承载原生面与事件），见 ADR-0038 决策 3。<br>**→ 2026-09-30（0.38.0）**：清偿完成。renderer 业务请求全部经 `utils/apiClient.ts`，基址只有 `utils/apiBase.ts` 一份；`window.okashi` 上**业务方法数为 0**，只剩 15 个原生面成员（`pick*` 3 / `window*` 8 / `on*` 3 / `getAppInfo`），并由 `pnpm check:architecture` 的 `ipc-native-surface-only` 门禁断言。最后一处滞留的业务 IPC 是 Anki，已迁到 `POST /api/anki/cards`。术语见本表 §架构边界与协作。 |
| **main-dev backend** | `apps/desktop/src/main-dev.ts`：名为 "dev" 实为随安装包发布的生产 backend（1487 行，HTTP 路由/直查 SQL/NLP 编排/fs.watch/4 条 spawn 管线五合一）。全仓最大上帝文件与误导命名。Phase 5 拆分并更名 `backend/server.ts`。<br>**→ 已消解**：该文件已不存在，职责拆入 `apps/desktop/src/main/{handlers,services,server,windows}`；四条 spawn 管线改为 worker_thread 内直调 `@okashi/indexer`（ADR-0038 决策 1），并由 `pnpm check:architecture` 的门禁守住（0.37.0 时为四条，0.38.0 起为五条；见 change-log/0.37.0.md 与 ADR-0039）。 |
| **打包态 spawn 断裂** | 生产包内仍 spawn `pnpm --filter @okashi/cli`（main-dev.ts:815 起），而 resources 无 pnpm/CLI——index/backfill/enrich/rebuild 四管线在发布版静默失败。P0 问题 F-02。<br>**→ 已清偿（0.37.0 C1）**：四条管线改为 worker_thread 内直调 `@okashi/indexer`（`workers/indexWorker.ts` + `services/indexTaskRunner.ts`），CLI 退为开发/运维入口；`pnpm check:architecture` 的 `no-child-process` 门禁守住回归。见 ADR-0038 决策 1。 |
| **rebuild 即迁移** | 当前 schema 演进机制：改表结构后靠文档约定提醒全量 rebuild。代价：`user_version` 恒为 0、rebuild 附带清空歌曲时长（indexer:452 把 duration 置 0）、无断点恢复。Phase 2 以 user_version 迁移 runner 取代。 |
| **派生表 / 用户数据表** | ADR-0011 固化的数据分层概念：派生表（lyric_tokens 等）可随时重建；用户/外部数据表（翻译、远端 id、同步水位）rebuild 必须保留。<br>**→ 2026-10-04（0.41.0）**：随在线歌单落地首批用户数据表 `remote_playlists` / `remote_tracks` / `remote_playlist_tracks`（rebuild 不触碰；歌词经 `remote:` 投影进派生表，可重投影再生）。见 ADR-0042。 |
| **静默降级** | 系统在关键资产缺失时不报错的文化模式：词典缺失→整句兜底 token（精度崩塌无告警）、worker 挂→进程内降级、search 异常→`catch { return [] }`。0.4.0 fallback 垃圾数据与 0.9.0 enrich 污染事故的共同放大器。<br>**→ 部分清偿（0.37.0 C6）**：搜索/词频的 `catch { return [] }` 与「后端未就绪 → 空结果」已改为显式抛错（`SearchQueryError`，界面显示错误态而非「没有找到结果」）。⚠️ **其余「逐条降级」（单曲元数据失败不阻断列表等）是刻意的容错语义**，不要按本条顺手清掉。 |
| **契约多份拷贝** | 同一契约在多处手抄且平行漂移：schema 知识三份（indexer DDL / search SQL / ranking 测试）、候选生成两套（cli.ts:82-128 vs searchEngine.ts:193-311，已分叉）、类型多份（SongMetadata×3）。Phase 2 收敛为单一权威。<br>**→ 0.38.0**：候选生成两套已收敛为 `@okashi/nlp` 的 `buildSearchCandidates` 单一实现（ADR-0039），两侧分歧以 `SEARCH_CANDIDATE_PRESETS` 参数固化，门禁 `pnpm check:search-recall`（golden 逐位比对）+ `single-recall-orchestration`。 |
| **考古层** | 已退役实现残留于仓库的沉积物：`search/src/index.js`（上一代 node:sqlite+FTS5 实现，且已提交进 src/）、`jp-nlp/dist/sudachi-analyzer.js`、`.deploy-app/AGENTS.md`（Kuromoji 时代）、生产库中 189 万行的废弃 FTS 表 `lyric_index`。 |
| **安全基线四缺** | Electron 层缺失的四项基线：CSP、导航锁定（will-navigate/setWindowOpenHandler）、权限请求处理器、autoUpdater。与 backend 网络敞口（F-01）共同构成 Electron 安全模型的 D+ 评级。 |
| ~~**媒体 kind 维度**~~ | <del>字幕搜索（SRT/ASS）的缺失抽象：schema/类型/扫描/查询四层均无"文本来源类型"字段（indexer:119 仅认 .lrc），且 songId 与 lrc 路径绑死、无配对音频不入库。Phase 3 的前置工作。</del><br>**✅ 已兑现（0.29.0）**：`media_kind` 判别列 + `video:` songId 命名空间已落地。见 ADR-0027。残留的**命名**债（`song_state` 列名语义重载、`subtitle_source` 词根游离）见 ADR-0030。 |
| **同步水位** | API 同步所需的增量标记。当前 `upsertSongState` 整行覆盖且 updated_at 每次刷 `Date.now()`，无法充当水位；删歌为硬删、无墓碑。Phase 4 的前置工作。 |

## 品牌资产与发布图标（0.82.0）

| 术语 | 定义 |
|------|------|
| **应用图标族（App Icon Set）** | 同一份品牌图形为桌面发布生成的全部图标资产：透明母版、真矢量源、Windows 多层 ICO、macOS ICNS 与通用 PNG。它们由 `pnpm build:icons` 一次生成，不允许手工改单层文件。见 ADR-0076。 |
| **图标母版（Icon Master）** | `apps/desktop/build/icon_master_1024.png`：1024×1024 RGBA、透明背景、主体长边 820px 的最高保真位图。它是 ICO/ICNS 的大尺寸来源，不是界面内的小图标。 |
| **图标安全区（Icon Safe Area）** | 图标母版中主体有效边界到画布边缘的最小留白；当前硬约束为至少 90px，主体长边 820px，用于避免 Windows/macOS 异形遮罩切边。 |
| **小尺寸图标层（Small-size Icon Tier）** | 16/24/32px 的专用渲染层：从 SVG 高倍渲染后压平符干格纹并补金色外缘，优先保证任务栏/资源管理器极小尺寸下的音符轮廓，不追求与 1024 母版逐像素一致。 |
| **界面品牌标记（In-app Brand Mark）** | 侧边栏顶部使用的 128px 派生 Logo（`src/renderer/assets/app-logo.png`），与平台应用图标同源生成。它表达品牌，不替代 Windows/macOS 的 exe / ICNS 图标。 |
| **图标外缘净化（Icon Defringe）** | 移除白底素材在 alpha 边缘残留的白色混合像素：先向内收缩掩膜，再用主体内部颜色向外 bleed 边缘 RGB，避免深色主题下出现 1px 白色光晕。 |
