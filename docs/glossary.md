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
| **原生面（Native Surface）** | 必须由 Electron 提供、无法用 HTTP 表达的能力，共三类 13 个成员：原生对话框（`pick*` 2 个）、窗口控制（`window*` 8 个）、事件推送（`on*` 3 个）。清单是**封闭的**（已移除 `pickVvmModelFile` 与 `getAppInfo`），新增须修订 ADR，并由 `pnpm check:architecture` 的白名单断言守住。 |
| **媒体字节例外** | 唯一不走业务通道 JSON 契约的一类：`<audio>` / `<video>` / `<img>` / CSS 只能吃 URL。当前四处，全部登记在 `apiClient.ts` 头部：`utils/audioUrl.ts`（audio-file）、`utils/mediaUrl.ts`（video-file，Range 流式）、`utils/coverUrl.ts`（cover-file）、`POST /api/tts/speak`（响应体是音频 blob，带 AbortController）。<br>⚠️ **不要为了「统一」把它们塞进 apiClient** —— 那会污染一个纯 JSON 契约的模块；也不要因为没登记就以为它「漏收」。 |
| **索引族（Index Family）** | `index` / `rebuild` / `backfill-durations` / `enrich-tokens` / `import-online` / `reproject` 六条管线（0.41.0 由四条扩为六条；ADR-0050 移除 `download-remote`）。同一时刻至多一个任务在跑；索引完成后的后台阶段是 **（rebuild 时先 `reproject`）→（增量索引时 `backfill`）→ `enrich` 串行链**（各自 fire-and-forget 会互相顶掉）；`rebuild` **只跑 reproject→enrich**，不触发全量音频解码。全部在 worker_thread 内直调 `@okashi/indexer`，桌面端**不得**为此 spawn 子进程（ADR-0038 决策 1；唯一显式外置工具白名单见 `ffmpegSlicer.ts`）。 |
| **第二真相（Second Truth）** | 同一条**跨进程共享**的规则 / 路径 / 口径存在第二处独立实现。判据不是「代码重复」，而是「改一处忘另一处就会产生分叉」。典型：曲库路径解析、词性口径、歌词文字判定、`songId` 兜底解析、API 基址。<br>_区别于_ 表现层的合理重复（CLI 与桌面端各自的输出格式、各自的 API response 形状）——那不是第二真相。 |
| **收口（Closure）** | 把**已确立**的架构边界执行到底，消灭残留的第二真相 / 第二条传输 / 第二套实现 / 悬空资源，且**不引入新边界、不新增抽象层**。判据：收口结束时门禁更严、豁免更少，而架构概念数量不增加。<br>_不是_：重构（重构会改变结构本身）；也不是「把不够优雅的代码变优雅」——那不构成收口的理由。 |
| **产品运行环境（Product Runtime）** | 应用被实际使用时的运行形态 = **Electron 桌面壳**（main + preload + renderer 三段俱全）。**唯一**的开发与产品运行环境。<br>_Avoid_：浏览器联调模式（已退场）。 |
| **浏览器联调模式（Browser Dev Mode）** | ⚠️ **已退场（0.85.0）** —— 原 `pnpm dev:desktop:browser` + `vite.config.ts` 无 preload 辅助环境已整体移除，修订见 ADR-0039；Electron 桌面壳为唯一开发与产品运行环境。 |

## NLP / 分词

| 术语 | 定义 |
|------|------|
| **Token** | 分析器输出的形态素单元，包含 `surface`（表层形）、`base`（词典形 / 屈折 lemma）、`pos`（词性；ja 为形态素词性、en 为 UPOS、zh 为 Jieba 词性、ko 为世宗词性）、`reading`（注音：ja 平假名 / zh 带声调拼音；en/ko 无）、`lang?`（**token 自身语言** ja/ko/zh/en，ADR-0072）。由 `NlpAnalyzer.analyze()` 返回。 |
| **Reading** | Token 的注音。ja：源自 IPADIC reading（片假名）经映射层转平假名；zh：Jieba/CC-CEDICT 数字声调拼音格式化为带声调符号拼音（`wo3→wǒ`）；ko：隐藏 `ko-dic` 与原文重复的 읽기（设为 `undefined`），认读走读时 Revised Romanization。用于 furigana 与 romaji/pinyin 生成。 |
| **Base form** | Token 的词典形/lemma（原形）。ja：IPADIC `base_form`；zh：简体形（繁→简归一）；ko：由 `@okashi/nlp` 韩语形态层从 `expression` / `first_pos` / `last_pos` 还原谓词 `~다` 原型、代词缩略及无空格紧邻 `NNG/XR + XSV/XSA` 派生词原型（ADR-0082）；en：上下文屈折 lemma（`built→build`、`better→good`、`children→child`）。用于搜索匹配与词典查词。 |
| **Sudachi**（历史） | 0.4.0–0.7.0 的日语引擎：sudachi.rs 的第三方 WASM wrapper（`sudachi@0.1.5`，上游 2021 停更），164MB 词典内嵌、每次调用 200–400ms 固定开销。**0.8.0 已被 Lindera 替换**（ADR-0008）。 |
| **Mode C**（历史） | sudachi 分词模式 C（数值 2）。0.8.0 起由 Lindera `normal` 模式承接（Phase 0 定案：五词回归全过，decompose 与 normal 输出一致）。 |
| **WASM**（历史） | 0.7.0 及以前 sudachi 的运行形态。0.8.0 起 NLP 引擎为 native N-API 绑定，WASM 退出分词链路（ADR-0008）。 |
| **批量分词**（历史） | ADR-0007 的 `\n` 拼接单次调用技巧，用于摊薄 sudachi-wasm 每次 200–400ms 固定开销。0.8.0 随 sudachi 移除（native 绑定 0.013ms/call，逐行直调即可）。 |
| **Lindera** | SakuraUta 的 CJK NLP 引擎（0.8.0 起，ADR-0008）：Rust 多语言形态素分析器（fork 自 kuromoji-rs，MIT），以词典切换覆盖日（IPADIC / IPADIC-Neologd / UniDic / SudachiDict）、韩（ko-dic）、中（Jieba 默认 / CC-CEDICT 备选）；无英语支持。英语自 ADR-0063 起走 `@okashi/nlp` 内的 wink + node-lemmatizer 分析器。 |
| **lindera**（原 lindera-nodejs） | Lindera 官方 Node 绑定（napi-rs，6 平台 prebuilds 含 win32-x64-msvc，与 ADR-0005 的 N-API 路线同构）；npm 包自 v6.0.0 起由 `lindera-nodejs` 改名为 `lindera`（v7.2.0 起含 UD Chinese GSD 重训 Jieba，ADR-0082）。SakuraUta 用 `loadDictionary(path)` + `new Tokenizer(dict, mode, userDict?)`；词典不在 npm 包内：开发态由 `pnpm fetch:dicts` 下载，安装版在设置页「分词词典」按需下载（版本随绑定推导 + sha256 pin）。 |
| **词典资产管线** | `scripts/fetch-lindera-dicts.mts`（开发态）与设置页下载（安装版）共用 `packages/nlp/src/dict-install.ts`：GitHub Releases 下载 zip（缓存在 `data/dicts-cache/`）→ sha256 校验 → 解压到 `data/dicts/lindera-<name>/`。v7.0.0 起词典二进制格式升为 v3（`metadata.json` `format_version >= 3` + `dict.trie` / `dict.valsidx` / `dict.words` / `matrix.mtx`），不兼容 v6/v2 旧目录。缺失时分析器仍会降级兜底 token；indexer 的 enrich 在写缓存前按可用语言跳过（ja / zh 用选中词典、ko 固定 ko-dic），避免 fallback 被永久缓存。设置页删除本地词典时只删目录与当前绑定版本缓存 zip，不动索引/token/用户词典。 |
| **用户词典** | `data/user-dict/<lang>.csv`（三列 surface,pos,reading，reading 为片假名）经 `loadUserDictionary(csv, 主词典.metadata())` 直载（官方示例用法；`buildUserDictionary` 预编译路线实测弃用）。用于 ACG 造词/流行语整词切分。⚠️ CSV 不支持 `#` 注释行（lindera 解析器 panic）；仓库种子 `ja.csv`（嗤う 等词条）经 .gitignore 白名单随仓库分发。修改后重启 backend 生效，已入库内容需 rebuild。 |
| **Decompose 模式** | Lindera 的复合词拆分模式（penalty 驱动），语义上对标 sudachi Mode C。Phase 0 定案用 normal（回归词输出一致，避免过度拆分）。 |
| **ko-dic** | Lindera 韩语词典（mecab-ko-dic 2.1.1，Apache-2.0）。无独立 `lemma` 字段，但 `details[4..7]` 提供 `type` / `first_pos` / `last_pos` / `expression`；由 `@okashi/nlp` 韩语形态层提取词干补 `~다` 并合并无空白紧邻的 `NNG/XR + XSV/XSA`（ADR-0082）。 |
| **CC-CEDICT** | Lindera 中文备选词典（CC BY-SA 4.0 数据）。schema 含 pinyin/繁体/简体/英文释义，无词性（全 `*`）且部分虚词读音偏古早字典音；保留为备选，不推荐用于学习展示。 |
| **Jieba** | Lindera 中文默认词典（ADR-0082；UD Chinese GSD 重训 + CC-CEDICT 补充拼音/繁简/释义；mecab-jieba / jieba 为 MIT，内含 CC-CEDICT 数据为 CC BY-SA 4.0）。单级词性，字段含 `part_of_speech` / `chartype` / `pinyin` / `traditional` / `simplified` / `definition`；用于学习展示与词汇搜索。 |
| **语种路由** | 分词前置层（0.8.0 落地，ADR-0008，`language.ts`）：每行 NFC 后按 script 判定——含假名→整行 ja（汉字不拆给 zh）、谚文→ko、汉字→zh、拉丁→en。**路由识别四语**；索引与完整学习面同步覆盖 `ja / en / zh / ko`（ADR-0082）：词形学习与完整学习读路径均按四语常量放行。路由缺省 / 兜底 token 用 `DEFAULT_ROUTE_LANGUAGE`，日语读音 / 罗马音用 `JAPANESE_READING_LANGUAGE`。查询侧同源闸门：`isLikelyJapaneseText` 控制动词变形扩展与 wanakana 归一，谚文输入跳过 toKana。⚠️ 行路由语种与 `Token.lang` 已分离：混排行可同时含多语 token；词频统计另用 `isWordStatsWordForLanguage` 作 cohort 防线（ADR-0072 / ADR-0082）。 |
| **英语分析器（English Analyzer）** | ADR-0063：`@okashi/nlp` 内的 wink-nlp + wink-eng-lite-web-model（tokenizer / UPOS）与 node-lemmatizer（屈折候选）组合。`I'm` 等 wink 未拆开的 clitic 做确定性后处理；`don't` 输出 `do` + `n't`，每个子 token 独立。无英语词典资产。 |
| **词形学习面（Token Learning Surface）** | 当前句与段落分词的分词展示、词性着色、词形还原与点击词典能力，支持 `ja` / `en` / `zh` / `ko`（`TOKEN_LEARNING_NLP_LANGUAGES` / `isTokenLearningNlpLanguage`，ADR-0082）。 |
| **完整学习面（Full Learning Surface）** | TTS、Anki、词频统计等完整学习能力，现已支持 `ja` / `en` / `zh` / `ko`（`FULL_LEARNING_NLP_LANGUAGES` / `isFullLearningNlpLanguage`，ADR-0082）。默认路由 / 兜底 token 用 `DEFAULT_ROUTE_LANGUAGE`，日语假名读音用 `JAPANESE_READING_LANGUAGE`；不得用单一常量同时表达这些概念。见 ADR-0064 / ADR-0082。 |
| **索引分词语种（Indexed NLP Language）** | 允许写入 `lyric_tokens` 并参与词汇搜索的语种，当前为 `ja` / `ko` / `zh` / `en`（`INDEXED_NLP_LANGUAGES` / `isIndexedNlpLanguage`），四语词元均同时服务完整学习面与词汇搜索。 |
| **napi-sudachi** | `@nikkei/napi-sudachi`：日经维护的 sudachi.rs napi-rs 绑定（Apache-2.0），直出 Mode C/normalizedForm/readingForm，配 SudachiDict（core 68.9MB）。调研结论（0.8.0）：仅日语、单一机构维护，作为 Lindera 日语精度闸门失败时的回退备选——**闸门通过，未启用**。 |

## 架构 / 运行时

| 术语 | 定义 |
|------|------|
| **worker_threads** | Node.js 内置的进程级线程 API。SakuraUta 用单 worker 承载分词引擎（0.8.0 起为 Lindera native 绑定），解除主线程阻塞（ADR-0002，ADR-0008）。 |
| **utilityProcess** | Electron 的进程 API。SakuraUta **不使用**——桌面端后端是 Node http server，用 worker_threads 而非 utilityProcess。 |
| **LRU 缓存** | `WorkerAnalyzer` 内部的 1000 条 FIFO LRU 缓存，键为歌词行文本。重复播放同曲时跳过 worker 通信。 |
| **索引任务句柄** | 索引族六类任务（index / rebuild / backfill-durations / enrich-tokens / import-online / reproject）的统一生命期契约：`{ kind, startedAt, progress, cancel(), done }`，族内**同一时刻至多一个**；新任务启动前按「抢占有向」决定先 cancel 在跑的那个（index/rebuild 可抢一切重写类与 light；import-online 可抢 light）。取代「fire-and-forget 子进程 + stdout 标记 + 无句柄」的旧形态。见 ADR-0038 决策 5、ADR-0042 与 ADR-0050。 |
| **用例层** | `main/usecases/*`：承载「业务规则 + 响应整形」的薄层，让 `handlers/*` 退回纯 transport。当前仅一处（`wordStats.ts` 词频整形）—— 它是职责边界，不是分层架构，新增规则优先考虑此目录但不要扩成通用 pattern。见 ADR-0038 决策 4。 |

## 数据模型

| 术语 | 定义 |
|------|------|
| **LRC** | `[mm:ss.xx]` 时间戳歌词格式，由 `@okashi/lyric-parser` 的 `parseLrcWithStats` 解析；可作为独立 `.lrc` 文件存在，也可作为 `lrc: string[]` 行数组内嵌于 `.suta` 歌词学习包中。 |
| **歌词学习包（Lyric Study Bundle / `.suta`）** | 取代独立 `.json` Sidecar 的单文件学习包（ADR-0079）：UTF-8 纯文本 JSON 容器，顶层必含 `schema`（`"sakurauta.lyric-study-bundle"`）、`formatVersion`（`1`）、`lrc: string[]`（原始 LRC 按行数组，不内嵌 `[yt:]`/`[youtube:]`）与 `grammar`（ADR-0078 无时间轴纯内容 Schema v3 对象），并可选包含顶层 `audioSources?: Record<string, string[]>`（按平台键分组存放规范化外部音源链接数组，如 `youtube`）。读取上限 6 MiB，拒绝符号链接；同目录同 basename 同时存在 `.suta` 与 `.lrc` 时无条件优先 `.suta`、忽略 `.lrc`，且容器损坏时绝不静默回退读 `.lrc`。应用内时间轴编辑（ADR-0069）只原子更新 `lrc` 数组、原样保留 `grammar` 与 `audioSources`；`grammarSidecar.ts` 只读校验 `grammar` 并通过 `anchorGrammarAnalysisToLrc` 按 NFC 正文在内存注入时间戳（`alignment` 为 `'full' \| 'partial' \| 'unmatched'`）。领域定义见 [`CONTEXT.md`](../CONTEXT.md) §歌词与播放。 |
| **lyric_tokens** | SQLite 表，映射每行歌词（`song_lyrics.id`）到其 tokens（`surface`/`reading`/`base_form`/`pos`/`lang`）。索引期写入，查询期只读；承载官方索引分词语种 `ja` / `ko` / `zh` / `en`（ADR-0057 / ADR-0063 / ADR-0064）。 |
| **song_state** | SQLite 表，跟踪每首歌的文本与媒体元数据（`text_path`/`media_path`/`text_mtime_ms`/`media_mtime_ms`/`file_size_bytes`/`modified_at_ms`/`duration_sec`/`updated_at`/`first_seen_at`/`media_kind`/`source_id`/`text_source_id`/`remote_text_path`/ETag/hash/`meta_title`/`meta_artist`/`meta_album`/`meta_has_cover`），所有列由 `@okashi/indexer` 一步建表。 |
| **song_lyrics** | SQLite 表，每行一条记录（`id`/`song_id`/`timestamp`/`original_text`/`media_kind`/`end_sec`）。**所有语言**的正文行与译文行都写 `original_text`；译文行保留供展示但零 token，原文搜索直接读此表（ADR-0054）。 |

> 历史注记：`JMDict`（`data/jmdict-eng-3.6.2.db` / `lookupGlosses`）、Sidecar v2（`songId + timeMs` / `exact` / `retimed` / 写回 `.json`）以及独立的 `.lrc` 旁侧 `.json` Sidecar 文件发现形态均已退场，现行以释义词典 SQLite 与 `.suta` 歌词学习包（内嵌 Schema v3 `grammar`，ADR-0079）为准。

## 显示 / 转换

| 术语 | 定义 |
|------|------|
| **Furigana** | 汉字上方注音的 ruby 标注（日语平假名 / 中文带声调拼音）。由 `buildFuriganaHtml` 按语言生成 `<ruby>` HTML。 |
| **Romaji** | 拉丁字母转写。日语有**两条刻意不同源的分段口径**（ADR-0033）：**按假名单位**（`formatKanaAsSpacedRomaji`）服务**滚动歌词**的罗马音行，**按分词**（`buildPerTokenRomajiText`）服务**分词面板**；韩语在读时按现行罗马字转写规则（Revised Romanization）实时生成（ADR-0082）。两者都是**读时计算**（`lyric_tokens` 没有 romaji 列），改口径不需要重建索引。 |
| **DisplayToken** | `{ surface: string; reading?: string }`——furigana/romaji 显示所需的最小 token 结构。 |

## 索引 / 搜索

| 术语 | 定义 |
|------|------|
| **增量索引** | `index()` 方法：stat 文件 → mtime diff → 仅处理变更歌曲。未变歌曲保留 DB 数据；`duration_sec` / `first_seen_at` 对未变音频保留（ADR-0068）。领域入口见 [`CONTEXT.md`](../CONTEXT.md) §扫描与索引。 |
| **全量重建** | `rebuild()` 方法：清空 `song_lyrics` / `lyric_tokens` / `song_state` / `song_subtitles` → 重新写入所有歌曲（`line_token_cache` 与用户数据表保留），只在设置页词典卡片底部维护入口或 `okashi rebuild` 触发（ADR-0068）。 |
| **两阶段入库** | ADR-0007 策略：阶段一（入库，秒级）写原文 + 兜底/缓存 token，零分词；阶段二（后台 `enrichTokens`）把未缓存行文本分词、写穿缓存并替换兜底 token。桌面端在 rebuild/index 完成后于 **worker_thread 内**串行跑 `（reproject →）[backfill] → enrich`（ADR-0038 决策 1：**不再派生子进程**，桌面端不得 spawn CLI）。若后台富化尚未覆盖在播歌曲，播放学习面（`/api/line-tokens`、`/api/lyrics-metadata`、`/api/song-lines`）走**读时按需实时分词**（仅内存 `WorkerAnalyzer`，零 SQLite 写锁争用）。 |
| **富化 (enrich)** | `enrichTokens()`：两阶段入库的第二阶段。只处理 `line_token_cache` 未命中的行文本，可安全重复调用（中断后可续）。CLI 命令 `okashi enrich-tokens`。0.8.0 实测瓶颈为逐 key DB 写入（~55 key/s，5.4 万 key ≈ 16 分钟）；0.17.2 根因修复——瓶颈实为逐 key 对 `song_lyrics.original_text` 的两次**无索引全表扫描**（DELETE 子查询 + SELECT），改为富化开始时一次全量读取构建 `original_text → lyric_ids` 内存映射 + 按 PK 前缀删除，实测 ~650 key/s（**≈11×**，含进程/词典启动开销的端到端值）。行集为快照语义：富化中途并发入库的新行由下一轮兜底。 |
| **line_token_cache** | SQLite 表：行文本（引擎前缀+路由结果+trim+NFC 为 key）→ token JSON 的持久缓存。内容寻址、跨 rebuild 复用（ADR-0007）。历史依次经 `lindera-v5:` → `v9:` → `v10-mixed:`；ADR-0082（lindera v7.2.0 升级、中文拼音格式化与韩语形态层）起升阶前缀，确保旧版中韩无形态/旧切分缓存不回灌。ja / zh 按各自选中词典 id 构键（zh 默认 `jieba`，ko 固定 `ko-dic`），en 使用 `wink-en-v1`。 |
| **兜底 token** | `tokenizeFallback` 产物：整 chunk 一个 token、`pos="unknown"`、无 reading。入库期占位使原文可搜，前端/释义可凭 pos 识别；富化后替换为真实 token。0.17.1 起与"未知词 token"区分：lindera 未知词（isUnknown）保留 unk.def 真实词性（嗤→名詞-一般、カワイイ→名詞-固有名詞-組織），不再压成 unknown——此前真实生僻字词会从分词面板/注音/搜索整体消失。 |
| **回填** | `backfillDurations()` 方法：为 `duration_sec = 0` 的歌曲后台解析音频时长并写回 DB（ADR-0004）。 |
| **动词变形扩展** | `expandJapaneseVerbForms`：将搜索词扩展为各种变形（て形、た形、可能形等），扩大召回。 |
| **读音候选扩展** | `expandReadingCandidates` / `expandKanaVariants`（0.17.1 落地，nlp）：查询侧把 ja 实词 token 的 reading（平假名）及其片假名形加入候选，配合 `searchAny` 的 `base_form OR reading` 列匹配，实现跨形召回（可愛い ↔ かわいい ↔ カワイイ）。纯查询侧、无需 rebuild 即生效；同音异词噪声由相关性排序压底。取代 0.14 前被 845c71c 重构误删的 JMdict 候选扩展（jmdict.db 已被 ADR-0015 词典库取代，未恢复）。 |
| **双路召回** | 查询层策略（0.9.0 落地，ADR-0009）：含汉字的查询同时走路由引擎与 ja（IPADIC）两路分析，候选取并集后 `base_form IN` 匹配。修复"日语汉字查询被识别成中文"（纯汉字无假名线索 → detectLanguage 判 zh → base 被简体化）。查询侧不受索引侧路由覆写影响（ADR-0010）。 |
| **汉字变体扩展** | `expandKanjiVariants`（0.9.0 落地，ADR-0009）：新字体↔旧字体（文化庁常用漢字表 362 对）与简体↔繁体（CC-CEDICT 源文本派生 3.5k 单字 + 35.6k 词对）两张静态 JSON 表（存于仓库根 `assets/kanji-variants/`）的对称闭包（深度 2，可达 铁→鐵→鉄），使跨输入法互搜成立。只作用于查询候选，不改索引。数据由 `scripts/build-kanji-map.mjs` 再生。约定：`data/` 只放动态生成物（gitignore），静态资产放根目录 `assets/`。 |
| **analyzeForSearch** | nlp 查询专用分析入口（0.9.0 落地，ADR-0009）：返回 `{ routed, jaPath }` 双路结果，供 CLI/桌面端构造候选；区别于索引侧 `analyze`（单路由）。worker 协议同名请求。 |
| **搜索相关性排序** | `searchAny` 排序（0.62.0 起）：形态优先级降序——`4`=某 token 的 `surface` 恰等于查询词（原文就是「壊す」）、`3`=原文包含查询串但被拆词、`2`=查询词根对应的词典形（`surface === base`）、`1`=同一词根的其它活用、`0`=仅读音/变体命中。查询调用方通过 `primaryBaseForms` 传入 analyzed content tokens / 英语分析 token 的词典形（desktop/CLI 共用 `collectPrimaryBaseForms`），用于区分「词典形」与「其它活用」。同优先级内按命中去重查询词数、命中 token 数、songId/time 稳定排序。ADR-0057 / ADR-0063 起 WHERE 匹配所有索引分词语种（`ja` / `ko` / `zh` / `en`）；词频统计按 `lang` 参数独立统计。 |
| **原文搜索（Raw Text Search）** | `searchRaw(query)`（0.62.0，ADR-0054）：直接对 `song_lyrics.original_text` 做字面连续子串匹配，覆盖所有语言与字幕正文；不依赖分析器 / 分词词典 / 语种检测，不调用 `buildSearchCandidates()`，不写 token。`instr(lower(...), lower(?))` 使 ASCII 大小写不敏感；`%` / `_` 是普通字符；查询 `trim()`，空查询返回空；不做 WanaKana / 罗马音 / NFC/NFD 归一化。只命中正文行（复用 `classifyStoredLyricLines()` 排除译文）。 |
| **原文命中范围（Raw Match Range）** | 原文搜索命中在 `original_text` 中的字面范围 `{ start, end }`，偏移为 JS UTF-16 code unit（不是 SQLite `instr()` 的码点位置）。主进程计算全部非重叠出现位置；renderer 只按范围切片高亮。词汇命中不带该字段。见 ADR-0054。 |
| **歌曲主语种** | `detectSongPrimaryLanguage`（0.9.2 落地，ADR-0010）：仅基于正文行（排除同时间戳译文行），按 CJK 行内「含假名行 / (含假名行 + 纯汉字行) ≥ 0.3 → `"ja"`，否则 `null`」（不计纯拉丁/韩文/符号行）。索引侧（入库/富化）对整首歌调用一次，结果经 `LanguageContext.songPrimary` 传入行级路由。查询侧不用。 |
| **路由覆写** | `detectLanguage(text, context)`（0.9.2 落地，ADR-0010）：`songPrimary === "ja"` 时含汉字且无假名/谚文的行由 zh 覆写为 ja（金輪際 / 一生懸命不再拆给 zh、注音不再出拼音）。假名/谚文/拉丁行与非日语歌曲不受影响。取代 ADR-0009"行级路由不改"的观测结论。 |

## 词性口径与展示分类

以下术语由词性语义色板（0.66.0）引入。

| 术语 | 定义 |
|------|------|
| **词性粗类（PosClass）** | `packages/core/src/pos-taxonomy.ts` 的三分类 `content / particle / other`，由 `classifyPos` 从词性首段派生；服务 `isContentPos` 与既有展示判定。不承载颜色。 |
| **词性展示分类（PosCategory）** | 展示层 5+中性色组 `noun / verb / adjective / modifier / function / other`，由 `posCategory` 从原始词性串派生（覆盖 ja / en / zh / ko）；只决定词性标签/徽标颜色，不改 `Token.pos`、统计 SQL 与召回。学习界面通过展示映射为 zh/ko 提供简短中文标签，tooltip 与分词调试页保留原始标签。 |
| **词性语义色板** | `--ok-pos-*` 的 5 个色相 + 中性色；暗/亮两套值；只挂在词性标签/徽标上，词形统一 `text-primary`。徽标背景由文字色 8% 与 `surface-2` 实底混色（锚定 surface-2，避免 hover 改变对比度）；10–11px 文字对实际背景 ≥4.5:1。`other` 用独立中性 `#9a9aa3`（暗）/ `#5f5f69`（亮），不跟随 `text-muted`。不注册到 `@theme inline`，避免与 Tailwind 内置字号档位撞名。 |
| **词性着色（POS coloring）** | 词性展示分类的颜色映射。不是独立开关：进入分词/词性展示即生效；没有逐类自定义、8+1 或完整词性色。 |

## 词频统计

以下术语由词频统计功能（0.12.0，ADR-0013）引入。

| 术语 | 定义 |
|------|------|
| **词频统计（word stats）** | 按词典形（`base_form`）聚合歌词 token 得到的用词统计，端点 `POST /api/word-stats`，查询实现 `SqliteSearchService.wordStats`。`lang` 支持 `ja` / `en` / `zh` / `ko` 四语切换，缺省日语；英语与韩语隐藏读音列。每条结果同时有 `songCount`（包含该词形的去重歌曲数）与 `tokenCount`（出现次数）；汇总为 `totalSongs` / `totalCount` / `totalWords` / `matchedWords`（ADR-0071）。排除 `pos = 'unknown'`（兜底 token）、空 `base_form`，以及一切非歌词文字 token（歌词文字判定，0.17.3 / ADR-0017——标点/符号/空格在任何口径下都不计入）。多读音/多词性取众数展示。查询由长驻只读 worker 执行：曲库范围读 `word_stats_library` + `word_stats_totals`，播放队列/当前歌曲读 `word_stats_by_song`；派生表由索引族在 token 变更后重建。结果按 500 条分页返回（`limit` / `offset` / `hasMore`），renderer 缓存以曲库版本 + 查询签名归属（0.17.4 / ADR-0018）。**统计词语言 cohort** 另由 `isWordStatsWordForLanguage` 判定；Token 级混合语种（ADR-0072）使混排行词元按各自 `lang` 进入对应榜单。 |
| **实词口径** | 词频统计默认口径。日语：`名詞 / 動詞 / 形容詞 / 形容動詞 / 形状詞 / 副詞`；英语：`NOUN / PROPN / VERB / ADJ / ADV`（排除 `PRON` / `NUM`）；中文（Jieba）：名词/动词/形容词/副词（排除代词 `r` 与数词 `m`）；韩语（ko-dic）：`NNG / NNP / NNB / VV / XSV / VA / XSA / MAG / MAJ`（排除代词 `NP`、数词 `NR`、助词、词尾与辅助用言 `VX`）。外加歌词文字判定兜底。与 core 的 `isRecallContentPos`（排除式，搜索**召回**口径）互为镜像但定义独立，**不得合并**——合并会静默改变召回（ADR-0039 决策 6）。 |
| **统计范围（scope）** | `library` = 整个曲库；`playlist` = 当前播放队列的歌曲集合（渲染进程活动队列 entries 去重 songIds 传参，hits/tracks 双模式同口径，ADR-0049）；`media` = 当前歌曲的单一 `songId`（身份取 `currentMediaSongId`，音频优先、视频兜底，0.55.0）。注意：`playlist` 的界面文案是「当前播放队列」，非歌单；`media` 的界面文案是「当前歌曲」。 |
| **首字筛选 / 单次词 / 统计词语言归属** | 实现分别由 `@okashi/core` 的 `normalizeWordStatsInitial`、`singleOnly` + `matchedWords`（ADR-0071）及 `isWordStatsWordForLanguage` 单一承担。领域定义见 [`CONTEXT.md`](../CONTEXT.md) §单词与读音。 |
| **歌词文字判定** | `isLyricToken`（0.17.3 落地，ADR-0017，`@okashi/core`）：两步合取——① 词性非记号类（IPADIC `記号-*`/`補助記号-*`/`空白-*`、英语 UPOS `PUNCT`/`SYM` 与旧 `symbol`、Jieba `x`/`w`、ko-dic `SY`/`SF`/`SE`/`SSO`/`SSC`/`SP`）；② 词典形去掉长音符与叠字符后仍含至少一个 Unicode `L`/`N` 字符（语言无关）。入库（indexer 两阶段写库前）与统计（`wordStats` 归并前）共用同一函数。 |
| **署名行判定** | `isCreditLine`（0.17.3 落地，ADR-0017，`@okashi/lyric-parser`）：行首「词/曲/编曲/作词/作曲/演唱/Lyrics by/Composed by 等 + 冒号或 by」窄形态。`parseLrcWithStats` 命中即整行排除并计入 `creditLineCount`（实测真实库 77,311 行命中 2,880 行 / 覆盖 1,231 首歌，无误伤、无歌曲变空）。 |
| **标题行判定** | `parseLrcWithStats` 排除首部 ≤2.5s、含明确破折号、且匹配 `songId` 标题/艺人一侧的「标题 - 艺人」行，并计入 `titleLineCount`；只在仍有其他正文行时生效。见 ADR-0017 的 2026-11-20 补充。 |

## 曲库版本与缓存失效

以下术语由 0.17.4 引入（ADR-0018），用于描述"查询参数没变但曲库换了"这一类陈旧数据的治理。

| 术语 | 定义 |
|------|------|
| **曲库版本（library revision）** | 主进程会话内单调递增计数（`main/services/libraryEvents.ts`），`emitLibraryUpdated(reason)` 每次自增并广播 `{revision, tokenRevision, reason, impact}`（ADR-0018 双域版本演化）。进程重启归零无碍：renderer 缓存同为会话级。 |
| **曲库变更事件** | 主进程 → renderer 的单向广播：`libraryEvents` → IPC `library-index-updated` → `preload.onLibraryUpdated`。原用于刷新歌曲列表（ADR-0016），0.17.4 起同时承载派生缓存作废信号，0.56.1 起按 `impact` 区分 `catalog` / `tokens` / `view`。 |
| **曲库版本探测** | 进入派生数据页面前的主动对版本：事件推送 `onLibraryUpdated`（原生面）+ HTTP `GET /api/library-revision`（业务通道），实现 `useLibraryRevision.syncCorpusRevision`。事件可能丢失（窗口未就绪等），探测保证"回到页面时版本一定对过"（原 IPC `library-revision` 通道已随 ADR-0038 决策 3 退场）。 |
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
| **远程曲目投影（Remote Projection）** | `song_lyrics` / `lyric_tokens` 中 songId 前缀为 `remote:` 的行集：它是 `remote_tracks.lyric_lrc` 的**派生投影**（可幂等再生），不是独立数据源。rebuild 清空后由**收敛式重投影**补回。 |
| **重投影（Reproject）** | **收敛式**：只补「有权威歌词、缺投影」的曲目，无缺空转（幂等）。**每条收尾链**（index / rebuild / import / 启动收敛）都先于 enrich 跑它 —— 被抢占或应用关闭中断后，由下一轮链或启动收敛自愈（ADR-0042 决策 7 的 2026-10-05 修订注记）。 |
| **后台收敛链（Background Convergence Chain）** | 索引 / 重建 / 导入结束与**应用启动**时排队的串行链：**reproject（收敛）→ [backfill] → enrich**。单飞合并（连续触发只保留最后一轮目标）、族内互斥由 `indexTaskRunner` 保证；运行状态（当前步 / `enrich` 进度 `processed` / `total` / 最近错误）进 `/api/settings` 与 `/api/settings/rebuild-status` 的 `backgroundPhase` 字段（失败不静默），供顶部状态提示条与词典设置页展示真实分词进度。backfill 只在增量索引路径参与（rebuild 与启动收敛不触发全量音频解码）。 |
| **播放直链解析（Playback Resolution）** | main 侧运行时解析播放直链：进程内 TTL 缓存 + 同曲单飞去重 + 上游失效重解析一次；**URL 不持久化**。实现只在 `remotePlaybackService`；`@meting/core` 仍只在 music-import（解析经其客户端接口调用）。 |
| **导入期受限标记（`remote_tracks.playable`）** | 导入时平台是否向匿名态提供完整音源的记录；`false` 只表示平台受限（VIP / 付费 / 版权），**不是播放期绝对不可播判据**。点击后仍由运行时取源（登录态 / gdstudio / 换源）裁决，失败才显式报错。 |
| **远程音频缓存（Remote Audio Cache）** | （批 2）独立后台抓取到 `data/cache/remote-audio/` 的音频副本：稳定 key（`sha1(songId)`）、`.part` → rename、并发 2、in-flight 去重、启动清孤儿、2 GB LRU、pin 保护在播曲目。**不是曲库**（无 `.lrc` 不满足入库配对；目录在扫描根外）；与「远程曲目投影」生命周期完全分离。 |
| **下载为本地（download-remote，已退场）** | 历史上曾是索引族第七类任务。**ADR-0050 已移除该产品能力与后端入口**；`remote_tracks.local_song_id` 历史列与读侧守卫亦已按零历史兼容基线清除。 |

## 网易云账号连接（0.48.0，ADR-0045）

以下术语由「可选连接网易云账号」引入（只做网易云 / 只读 / 用户自有账号；外部平台凭据维持不做）。

| 术语 | 定义 |
|------|------|
| **账号连接（Account Connection）** | 扫码登录 + `safeStorage` 会话持久化 + 登录态取源 + 个人歌单。领域定义见 [`CONTEXT.md`](../CONTEXT.md) §在线歌单与导入。 |
| **登录态通道（`netease-session`）** | 取源链**最前段**的解析通道（`SourceChannel` 第三值）：用账号 cookie 解析直链；会员曲可得完整音源，非会员仍返回 30 秒试听片段 ⇒ **必须过完整性闸门**（`completeness.ts`：`freeTrialInfo` 优先 + 字节/时长指纹，单一实现）。播放沿用 `remote_tracks.source_channel` 落库值；永久下载已退出（ADR-0050）。 |
| **会话存储（netease-session.bin）** | `data/` 下 `safeStorage` **加密**的会话文件（cookie + 展示资料）；加密不可用**不降级明文**（会话仅本次运行，UI 明示 `storage: 'memory'`）。凭据只进 Main，HTTP 响应/日志均不含 cookie。唯一放宽 = `workerData` 内存传递（import-online 的取源在 worker 内，ADR-0045 显式记录）。 |
| **扫码登录四态** | `login/qrcode/client/login` 的 800 已过期 / 801 待扫码 / 802 已扫码待确认 / 803 已确认（响应 set-cookie 携带登录凭据）。轮询由 renderer 驱动、关面板即停；803 后以 `w/nuser/account/get` 读资料（`anonimous` 壳 = 未登录）。 |
| **账号歌单导入（account import）** | 账号歌单/「我喜欢的音乐」进入在线歌单体系的动作：复用 `import-online` 任务（`liked` 在 worker 内按 `likedIds + songDetails` 构造合成歌单）；已导入项走既有**同步**端点（歌词只补缺）。「我喜欢的音乐」用合成 id `likelist:<uid>`（uid 持久化，换号显式拒绝）。零新表零迁移。 |

## LRC 外链音源（0.83.0，ADR-0077）

以下术语由「LRC 绑定 YouTube 外链音源」引入：

| 术语 | 定义 |
|------|------|
| **外链音源曲目（Linked-Source Track）** | 在 `song_state` 中登记、由 `lyricsDirs` 下带 `[yt:...]` / `[youtube:...]` 标签的 `.lrc` 或带顶层 `audioSources.youtube` 的 `.suta` 歌词学习包驱动入库的音频曲目：`source_id = 'external:youtube'`、`media_path = 'youtube:<11位videoId>'`。保留普通本地曲库的目录归属、ADR-0069 源文件时间轴编辑与 ADR-0078/0079 段落解析；同歌曲名在本地已有音频文件时本地优先，互转原位更新而不产生双份记录。领域定义见 [`CONTEXT.md`](../CONTEXT.md) §扫描与索引。 |
| **音源声明（Media Source Tag）** | 独立 `.lrc` 中为首部非时间轴元数据标签 `[yt:<id或链接>]`（权威）与 `[youtube:<id或链接>]`（别名，大小写不敏感）；在 `.suta` 学习包中则为顶层 `audioSources` 平台映射表（首期键 `"youtube"`，存储洁净 `https://youtu.be/<11位videoId>` 数组；`.suta` 内嵌 `lrc` 不得再含 `[yt:]`）。两者互不交叉：`.lrc` 仅读文本标签、`.suta` 仅读 `audioSources`。经 `normalizeYoutubeVideoId` 归一化为 11 位 `videoId`（剥离 `&list=` / `&t=` / `&si=` 等分享参数），扫描索引取首条有效声明（跳过无效项并记 warn，全无效则跳过）；元信息面板对 `.suta` 展示 `audioSources.youtube` 全部有效链接。时间轴编辑器保存偏移/文本时 `.lrc` 保留非时间轴标签、`.suta` 原样保留 `audioSources`。 |
| **YouTube 沙箱取流（YouTube Sandbox Streaming）** | 不依赖外部 `yt-dlp` 与 AGPL-3.0 代码的纯 JS 游客态取流方案：主进程通过 `youtubei.js` + `bgutils-js` + `googlevideo` 解析纯音频流（`itag 251` > 高码率 Opus > `itag 140` > 其他纯音频，优先原声/默认轨），将播放器签名解密与 BotGuard PO Token 生成隔离在无 Node、禁用外网权限的隐藏 Electron sandbox `BrowserWindow` 中执行；音频缓存于 `data/cache/remote-audio/`（key 为 `${songId}::yt:${videoId}`，2 GB LRU 与在播 pin 保护），封面缩略图缓存于 `covers/`。受登录态校验 / 地区限制 / 风控拦截时返回显式中文 `RemoteMediaError`（403/404/502/503）。 |

## 构建 / 工具链

| 术语 | 定义 |
|------|------|
| **electron-vite** | 基于 Vite 的 Electron 构建编排工具，统一管理 main / preload / renderer 三段。SakuraUta 的桌面端构建入口（`electron.vite.config.ts`），产物输出到 `out/`（ADR-0006）。 |
| **ABI** | Node 原生模块的二进制接口版本（`process.versions.modules`）。系统 Node 24.x 为 137，Electron 45.5.0（Node 24.22.3）为 150（内嵌 V8 更新）。ABI 不匹配的原生模块无法互相加载（ADR-0005）。 |
| **N-API** | Node-API，跨 ABI 稳定的原生模块接口。better-sqlite3 13.x 基于 N-API 随包内置 `prebuilds/`，Node 与 Electron 通用，无需 electron-rebuild（ADR-0005）。 |
| **EPERM / 文件锁** | Windows 下被进程加载的 `.node`（DLL）允许改名但禁止删除，`unlink` 报 `EPERM`。排查方式：PowerShell 枚举各进程 Modules 中落在仓库 `node_modules` 内的文件（ADR-0005）。 |
| **out/** | electron-vite 产物目录：`out/main/` 含 5 个入口（`main.js`、`indexWorker.js`、`wordStatsWorker.js`、`edgeTtsWorker.js`、`dictionaryImportWorker.js`），`out/preload/preload.cjs`，`out/renderer/`。 |
| **ELECTRON_RENDERER_URL** | electron-vite dev 注入的环境变量，指向 renderer dev server。`main/windows/mainWindow.ts` 据此判定 dev 模式并加载页面。 |
| **LF 规范（LF canonical）** | 仓库文本文件的唯一换行符：Git 索引与 Windows 工作区都是 LF。`.gitattributes` 的 `* text=auto eol=lf` 是硬约束，`.editorconfig` 与 Prettier 负责编辑器 / 格式化器跟随。例外：未来 `.bat` / `.cmd` 用 CRLF，grammar repetition fixture 用 `-text` 保字节（ADR-0074）。 |
| **本地门禁与 CI（Local Gate & CI）** | `.husky` 在 commit / push 前执行：`pre-commit` 跑 lint-staged，`pre-push` 跑 `pnpm check`（lint + format:check + typecheck + check:architecture + check:app-icons + check:agents-budget）；`.github/workflows/ci.yml` 运行 `pnpm build`、`pnpm check`、`pnpm test`（全仓包 + 101 个桌面端测试）、全部 9 项离线专项门禁与 `electron-vite build`（`check:search-recall` 依赖 `data/dicts/`、`check:packaged-desktop` 依赖打包产物，保留本地验证）。 |

## 工程审计（2026-08-08）

以下术语来自 2026-08-08 工程健康审计（ADR-0011），逐条标注当前状态：

| 术语 | 定义 |
|------|------|
| **双数据通道** `[已闭环]` | **已清偿**（0.37.0 C3 + 0.38.0 收口 + 0.85.0 复审）。renderer 业务请求全部经 `utils/apiClient.ts`（基址只有 `utils/apiBase.ts` 一份）；`window.okashi` 业务方法数为 **0**，只剩 **13 个**原生面成员（`pick*` 2 / `window*` 8 / `on*` 3；已移除 `pickVvmModelFile` 与 `getAppInfo`），由 `ipc-native-surface-only` 门禁断言。 |
| **main-dev backend** `[已消解]` | 原 `apps/desktop/src/main-dev.ts` 已删除，职责拆入 `apps/desktop/src/main/{handlers,services,usecases,server,windows,workers}`；索引管线在 `worker_thread` 内直调 `@okashi/indexer`，`handler-no-db` 收紧至禁止 `better-sqlite3`、`services/indexDb`、`openIndex*` 与 `.prepare(`。 |
| **打包态 spawn 断裂** `[已闭环]` | 原生产包内 spawn `pnpm --filter @okashi/cli` 已清偿（0.37.0 C1）；`no-child-process` 仅单文件放行 `ffmpegSlicer.ts` 调用系统 `ffmpeg`（0.85.0 取代 `fluent-ffmpeg`）。 |
| **rebuild 即迁移** `[已闭环]` | 已收敛为零历史兼容基线（0.85.0）：`meta_*` 与全部现行表结构由 `@okashi/indexer` DDL 一步建表，移除 `schema-migration.ts` 与运行期列迁移；schema 变更直接触发 `rebuild`。 |
| **派生表 / 用户数据表** `[已落地]` | ADR-0011 分层概念：`song_lyrics`/`lyric_tokens`/`word_stats_*` 可随时重建；`remote_playlists`/`remote_tracks`/`remote_playlist_tracks` 在 `rebuild` 期间保留（ADR-0042）。 |
| **静默降级** `[已闭环]` | 搜索 / 词频已收敛为显式抛 `SearchQueryError`（0.37.0 C6）；单曲元数据读取失败等**特意容错语义**继续按逐条降级保留。 |
| **契约多份拷贝** `[已闭环]` | 候选生成已收敛为 `@okashi/nlp` 的 `buildSearchCandidates`（ADR-0039）；路径解析、词性口径、`songId` 兜底解析与词频筛排/排序类型已收敛至 `@okashi/core`；`parseSongIdFallback` / `findWorkspaceRootSync` / `httpBody` 第二真相于 0.85.0 清除。 |
| **考古层** `[已清理]` | 历史上残留的旧 `node:sqlite` / `sudachi` / `.deploy-app/AGENTS.md` / 旧表迁移动作已清除。 |
| **安全基线** `[历史]` | Electron 壳安全基线基调记录（CSP / 导航锁定 / `sandbox` / `safeStorage` 随功能逐步落地）。 |
| ~~**媒体 kind 维度**~~ `[已兑现]` | `media_kind` 判别列与 neutral `song_state` / `song_subtitles` 命名已完整落地并合入一步 DDL（ADR-0027 / ADR-0030）。 |
| **同步水位** `[待未来扩展]` | API 多端增量同步水位与删除墓碑保留作未来演进概念，未实施。 |

## 品牌资产与发布图标（0.82.0）

| 术语 | 定义 |
|------|------|
| **打包态工作区布局（Portable Install Layout）** | Windows 打包版与免安装便携包（`zip`）将全部运行期写入隔离在安装/解压目录内：`<installDir>/data/` 存放 `settings.json`、`okashi.sqlite`、`dictionaries.sqlite`、`dicts/`、`user-dict/` 与各类缓存，`<installDir>/user-data/` 存放 Electron/Chromium `userData`（取代过去的 `AppData\Roaming\SakuraUta`）；启动前同步探测目录可写性，若装在受限目录则直接弹窗中止而绝不静默回退 C 盘。见 ADR-0085。 |
| **稳定根作用域 songId（Root-scoped Audio Song ID）** | 为使不同扫描根下的同名音频/学习包互不覆盖且不随配置排序漂移，本地音频条目 `songId` 形如 `root:<8位rootSha1>/<相对去扩展名路径>`（`root` 经 `path.resolve`、`/` 归一化、NFC 与 Windows 小写折叠后取 SHA-1 前 8 位）。展示层统一经 `stripMediaPrefix` / `parseSongIdFallback` 剥离前缀。见 ADR-0086。 |
| **WebVTT 字幕解析** | `@okashi/lyric-parser` 在 `.ass` 与 `.srt` 之外统一支持的第三种字幕格式（`SubtitleFormat = 'ass' | 'srt' | 'vtt'`），支持 `WEBVTT` 头、`NOTE`/`STYLE`/`REGION` 块、`MM:SS.mmm` / `HH:MM:SS.mmm` 时间戳、cue setting 参数与 `<v>`/`<i>`/`<b>`/`<c>` 行内标签剥离。音视频均按文本扩展名分派字幕解析并写入 `end_sec`。见 ADR-0086。 |
| **应用图标族（App Icon Set）** | 同一份品牌图形为桌面发布生成的全部图标资产：透明母版、真矢量源、Windows 多层 ICO、macOS ICNS 与通用 PNG。它们由 `pnpm build:icons` 一次生成，不允许手工改单层文件。见 ADR-0076。 |
| **图标母版（Icon Master）** | `apps/desktop/build/icon_master_1024.png`：1024×1024 RGBA、透明背景、主体长边 820px 的最高保真位图。它是 ICO/ICNS 的大尺寸来源，不是界面内的小图标。 |
| **图标安全区（Icon Safe Area）** | 图标母版中主体有效边界到画布边缘的最小留白；当前硬约束为至少 90px，主体长边 820px，用于避免 Windows/macOS 异形遮罩切边。 |
| **小尺寸图标层（Small-size Icon Tier）** | 16/24/32px 的专用渲染层：从 SVG 高倍渲染后压平符干格纹并补金色外缘，优先保证任务栏/资源管理器极小尺寸下的音符轮廓，不追求与 1024 母版逐像素一致。 |
| **界面品牌标记（In-app Brand Mark）** | 侧边栏顶部使用的 128px 派生 Logo（`src/renderer/assets/app-logo.png`），与平台应用图标同源生成。它表达品牌，不替代 Windows/macOS 的 exe / ICNS 图标。 |
| **图标外缘净化（Icon Defringe）** | 移除白底素材在 alpha 边缘残留的白色混合像素：先向内收缩掩膜，再用主体内部颜色向外 bleed 边缘 RGB，避免深色主题下出现 1px 白色光晕。 |
