# okashi 术语表 (Glossary)

本术语表定义 okashi 项目中使用的核心术语，供所有 agent 和贡献者参考。

## NLP / 分词

| 术语 | 定义 |
|------|------|
| **Token** | 分析器输出的形态素单元，包含 `surface`（表层形）、`base`（词典形）、`pos`（词性）、`reading`（平假名注音）。由 `JpNlpAnalyzer.analyze()` 返回。 |
| **Reading** | Token 的平假名发音。源自 sudachi 的 `dictionary_form`（片假名）经 `katakanaToHiragana` 转换。用于 furigana 和 romaji 生成。 |
| **Base form** | Token 的词典形/lemma（原形）。源自 sudachi 的 `normalized_form`。用于搜索匹配（如"食べた"→"食べる"）。 |
| **Sudachi** | 日语形态分析器（sudachi.rs）的 WASM 编译版（`sudachi ^0.1.5` npm 包）。okashi 的唯一 NLP 引擎。词典 164MB 内置于 WASM 二进制。 |
| **Mode C** | sudachi 分词模式 C（数值 2）：最长切分 + 命名实体识别。适合歌词中长词和专有名词。另有 Mode A（短切分）和 Mode B（中切分），本项目不使用。 |
| **WASM** | WebAssembly。sudachi 编译为 WASM，在 Node 中通过 `import('sudachi')` 动态加载。`tokenize()` 是同步调用（ADR-0002 缓解）。实测每次调用有 ~200-400ms 固定开销（与文本长度几乎无关，发布版 0.1.5 疑似未优化构建），真实歌词约 9ms/行（mode C）——批量分词的动机（ADR-0007）。 |
| **批量分词** | 把多行歌词用 `\n` 拼成单次 `tokenize` 调用摊薄固定开销（`\n` 稳定独立成 token，可拆回逐行并逐行校验 surface 拼接，失败回退单行）。实测 1000 行/调用 ≈ 0.7ms/行（短文本）。`tokenizeTextsBatched` 实现，worker 与进程内共用（ADR-0007）。 |

## 架构 / 运行时

| 术语 | 定义 |
|------|------|
| **worker_threads** | Node.js 内置的进程级线程 API。okashi 用单 worker 承载 sudachi WASM，解除主线程阻塞（ADR-0002）。 |
| **utilityProcess** | Electron 的进程 API。okashi **不使用**——桌面端后端是 Node http server，用 worker_threads 而非 utilityProcess。 |
| **LRU 缓存** | `WorkerSudachiAnalyzer` 内部的 1000 条 FIFO LRU 缓存，键为歌词行文本。重复播放同曲时跳过 worker 通信。 |

## 数据模型

| 术语 | 定义 |
|------|------|
| **LRC** | `[mm:ss.xx]` 时间戳歌词格式，由 `@okashi/lyric-parser` 的 `parseLrcWithStats` 解析。 |
| **lyric_tokens** | SQLite 表，映射每行歌词（`song_lyrics.id`）到其 tokens（`surface`/`reading`/`base_form`/`pos`）。索引期写入，查询期只读。 |
| **song_state** | SQLite 表，跟踪每首歌的文件元数据（`lrc_mtime_ms`/`audio_mtime_ms`/`file_size_bytes`/`duration_sec`）用于增量索引。 |
| **song_lyrics** | SQLite 表，每行一条记录（`song_id`/`timestamp`/`original_text`）。 |
| **JMDict** | 日英词典（`data/jmdict-eng-3.6.2.db`），用于释义查询（`lookupGlosses`）。 |

## 显示 / 转换

| 术语 | 定义 |
|------|------|
| **Furigana** | 汉字上方注音的 ruby 标注。由 `buildFuriganaHtml` 生成 `<ruby>` HTML。 |
| **Romaji** | 日文罗马字（拉丁字母转写）。由 token readings 经 `formatKanaAsSpacedRomaji` 生成，按原始文本空格分段。 |
| **DisplayToken** | `{ surface: string; reading?: string }`——furigana/romaji 显示所需的最小 token 结构。 |

## 索引 / 搜索

| 术语 | 定义 |
|------|------|
| **增量索引** | `index()` 方法：stat 文件 → mtime diff → 仅处理变更歌曲。未变歌曲保留 DB 数据。 |
| **全量重建** | `rebuild()` 方法：清空所有表 → 重新写入所有歌曲。两阶段入库后不再在入库期跑 sudachi（ADR-0007）。 |
| **两阶段入库** | ADR-0007 策略：阶段一（入库，秒级）写原文 + 兜底/缓存 token，零 WASM；阶段二（后台 `enrichTokens`）把未缓存行文本用 sudachi 分词、写穿缓存并替换兜底 token。桌面端在 rebuild/index 后 fire-and-forget 派生 `enrich-tokens` 子进程。 |
| **富化 (enrich)** | `enrichTokens()`：两阶段入库的第二阶段。只处理 `line_token_cache` 未命中的行文本，可安全重复调用（中断后可续）。CLI 命令 `okashi enrich-tokens`。 |
| **line_token_cache** | SQLite 表：行文本（trim+NFC 为 key）→ sudachi token JSON 的持久缓存。内容寻址、跨 rebuild 复用，使二次及以后的 rebuild 秒级且 token 完整（ADR-0007）。 |
| **兜底 token** | `tokenizeFallback` 产物：整 chunk 一个 token、`pos="unknown"`、无 reading。入库期占位使原文可搜，前端/释义可凭 pos 识别；富化后替换为真实 token。 |
| **回填** | `backfillDurations()` 方法：为 `duration_sec = 0` 的歌曲后台解析音频时长并写回 DB（ADR-004）。 |
| **动词变形扩展** | `expandJapaneseVerbForms`：将搜索词扩展为各种变形（て形、た形、可能形等），扩大召回。 |

## 构建 / 工具链

| 术语 | 定义 |
|------|------|
| **electron-vite** | 基于 Vite 的 Electron 构建编排工具，统一管理 main / preload / renderer 三段。okashi 的桌面端构建入口（`electron.vite.config.ts`），产物输出到 `out/`（ADR-0006）。 |
| **ABI** | Node 原生模块的二进制接口版本（`process.versions.modules`）。系统 Node 24.x 为 137，Electron 42.8.0 为 146（内嵌 V8 更新）。ABI 不匹配的原生模块无法互相加载（ADR-0005）。 |
| **N-API** | Node-API，跨 ABI 稳定的原生模块接口。better-sqlite3 13.x 基于 N-API 随包内置 `prebuilds/`，Node 与 Electron 通用，无需 electron-rebuild（ADR-0005）。 |
| **EPERM / 文件锁** | Windows 下被进程加载的 `.node`（DLL）允许改名但禁止删除，`unlink` 报 `EPERM`。排查方式：PowerShell 枚举各进程 Modules 中落在仓库 `node_modules` 内的文件（ADR-0005）。 |
| **out/** | electron-vite 产物目录：`out/main`（main.js + main-dev.js）、`out/preload`（preload.cjs）、`out/renderer`。取代旧的 `dist/`。 |
| **ELECTRON_RENDERER_URL** | electron-vite dev 注入的环境变量，指向 renderer dev server。main.ts 据此判定 dev 模式并加载页面。 |
