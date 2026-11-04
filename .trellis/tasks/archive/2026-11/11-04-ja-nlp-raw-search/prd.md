# 日语专用 NLP 收敛与全语言原文搜索

## Goal

正式收敛 SakuraUta 的官方 NLP 边界：**官方只提供日语形态素分析与日语词汇搜索；所有语言（含日语）的歌词与字幕正文都保存原文，并提供独立、字面连续的原文搜索。**

两种搜索在服务层、HTTP API 与 UI 上明确分离：原文搜索不进入 `buildSearchCandidates()`，不依赖分析器、分词词典或语种检测，也不向 `lyric_tokens` 写入任何伪 token。

## Context

- 当前索引器对所有非译文行调用 `tokenizeFallback()`，再由后台 enrich 给 ja/ko/zh/en 写真实 token；`line_token_cache` 的 key 含路由与日语词典标识，`rebuild` / `index` 都不清缓存。
- 当前搜索只有 token 路径：`searchAny()` 按 `lyric_tokens.base_form` / `reading` 匹配；`SearchHitItem.tokens` 是必填字段；没有原文查询。
- 当前搜索页在输入时就对非日语文本做 WanaKana `toKana()`；历史是 `string[]`；`SongHitsCard` 在 tokens 为空时回落 `rawText`，但 Anki 按钮依赖 tokens。
- 当前设置页与 API 返回六套词典（日语四项 + ko-dic + CC-CEDICT），分词调试页共用同一接口；设置页说明仍写“韩语/中文词典仅提供下载”。
- 项目**未正式发行、无真实用户**。本任务不写旧版本兼容代码：旧 DB 的派生 token / `line_token_cache` 不做自动迁移或历史清理；需要干净数据时执行一次 rebuild。`song_lyrics.original_text` 是用户资产，任何策略都不删除它。

## Scope

### In

1. 索引：所有有效歌词行 / 字幕正文行写 `song_lyrics.original_text`；只有路由为 `ja` 的行生成 token 与写缓存。
2. 搜索：新增 `searchRaw()` 原文搜索（SQLite `instr()` 字面匹配），与日语词汇搜索完全分离。
3. API / 类型：`/api/search` 增加 `mode=vocabulary|raw`；原文结果带命中范围；词汇查询只认 `lang='ja'`。
4. UI：搜索页增加「词汇搜索 / 原文搜索」切换；原文模式不做 WanaKana；历史按模式分离；原文高亮、播放定位、队列与视频交互保持。
5. 设置：官方设置页只展示四套日语分词词典；API 默认 official scope；分词调试页仍可看全部；不删除已装非日语词典。
6. 文档：`PRODUCT.md`、`README.md`、`packages/search/README.md`、`docs/glossary.md`、`CONTEXT.md`、ADR-0054、change-log 0.62.0。
7. 回归：索引、搜索、字幕、播放队列、Anki 空 token、设置页、性能门槛。

### Out

- 不引入 FTS5 / trigram / 独立全文搜索引擎。
- 不新增 NLP 引擎、语言检测或翻译能力。
- 不删除 Lindera 底层的 ko/zh 分析代码、`en-tokenizer`、词典定义或通用安装机制。
- 不删除用户已安装的 ko-dic / CC-CEDICT 目录，也不在官方设置页提供它们的删除入口。
- 不改变数据库 schema（`song_lyrics` / `lyric_tokens` / `line_token_cache` / `song_state` 结构不变）。
- 不改变词频统计口径（继续 `lang='ja'` + `pos != 'unknown'` + 歌词文字判定）。
- 不重构播放、曲库、在线 Provider、TTS、Anki 等无关模块。
- 不做旧版本 DB / 搜索历史的兼容迁移或清理代码。
- 不重新设计搜索页布局、结果卡片视觉或歌级 / 单句播放交互。

## Requirements

### R1 产品边界与官方 NLP 口径

- 官方 NLP 只承诺日语：日语形态素分析、词形还原、假名注音、罗马音、日语词汇搜索。
- 原文搜索对全部语言开放：中文、韩语、英语、日语及其他任意文字。
- 非日语语言的 NLP 学习能力不属于官方发布承诺；底层机制保留为社区扩展点。
- 文档不得再声称官方支持完整韩语 / 中文 NLP 学习。

### R2 所有语言原文入库

- 所有有效歌词行、字幕正文行（`role='text'`）必须写入 `song_lyrics.original_text`，与是否安装分词词典、NLP 是否成功无关。
- 复用现有 `song_lyrics` / `lyric_tokens` 分离设计；不新增原文列、不新增表。
- 译文行继续保留在 `song_lyrics` 仅供展示，零 token、不参与搜索与词频统计。
- 字幕正文 / 译文判定、时间戳配对、`end_sec` 取值与合并规则不得回归。

### R3 官方只处理日语 token

- 只有最终 `detectLanguage(text, context) === 'ja'` 的正文行执行日语 NLP，生成 `surface` / `base_form` / `reading` / `pos` / `lang`。
- `ko` / `zh` / `en` / `null` 路由的正文行：
  - 只保存 `original_text`；
  - 不生成真实 token；
  - 不生成 `pos='unknown'` 的整行兜底 token；
  - 不读取、不写入 `line_token_cache`；
  - 不写入 `lyric_tokens`。
- 日语主导歌曲中的纯汉字行继续遵守 `songPrimary` 覆写（含假名行占比 ≥ 0.3 → `ja`）。
- 含假名的日拉混排行按现有路由为 `ja`，继续执行日语分析；纯拉丁行路由为 `en`，不执行日语分析。
- 日语词典全部缺失时：原文搜索仍正常；日语 token 继续遵守现有缺词典安全策略（阶段一兜底 + enrich 跳过），不改变既有降级行为。
- `rebuild` 与增量 `index` 都遵守同一策略；远程曲目投影（`projectRemoteTrackUnlocked`）同样只给 ja 行生成 token。
- 旧 DB 不做自动迁移：旧 ko/zh/en 缓存不会因构造 key 而被读取；旧非日语 `lyric_tokens` 靠 `searchAny` 的 `lang='ja'` 过滤不可见。需要物理清理时执行一次 rebuild，不写迁移代码。

### R4 原文搜索后端

- `packages/search` 新增独立的 `searchRaw(query)`；不调用 `buildSearchCandidates()`，不依赖 `@okashi/jp-nlp`、分析器或词典。
- SQL 优先使用 SQLite `instr()`，按 `song_lyrics.original_text` 字面连续子串匹配：
  - `%`、`_` 等字符不得被当作 LIKE 通配符；
  - ASCII 字母大小写不敏感（`instr(lower(original_text), lower(?))`）；
  - 非 ASCII 大小写不做折叠（SQLite `lower()` 只支持 ASCII）；
  - 查询 `trim()`；空 / 纯空白返回空结果；
  - 不做 WanaKana、罗马音、语种检测或 Unicode NFC/NFD 归一化（NFC 与 NFD 视为不同字面文本）。
- 原文搜索只命中正文行；译文行通过 core 的 `classifyTimedLyricLines`（或按 songId 分组的共享 helper）排除，不在 SQL 里复制第二份“同时间戳第 2 条是译文”的规则。
- 结果按歌曲聚合、保留 `media_kind`、`songId`、`timestamp`、`original_text`；排序稳定（`song_id, timestamp, id`）；遵循现有 `limit`。
- 每条命中由主进程计算 `matches: Array<{ start, end }>`，偏移使用 JavaScript UTF-16 code unit；返回全部非重叠出现位置。不得使用 SQLite `instr()` 的码点位置作为 JS 偏移（astral 字符下二者不同）。
- 查询失败继续抛 `SearchQueryError`（`db_unavailable` / `sql_failed`），不得吞成零结果。
- 第一版不引入 FTS5；性能验收门槛见 R8。

### R5 HTTP API 与类型契约

- `GET /api/search?word=<query>&mode=vocabulary|raw`；缺省 / 未知 mode 按 `vocabulary` 处理。
- 原文模式只要求 `searchService` 可用，不要求分析器可用；分析器未初始化时词汇搜索仍显式报错，原文搜索照常工作。
- `SearchHitItem.tokens` 继续必填；原文命中返回 `tokens: []`，新增可选 `matches?: RawMatchRange[]`。
- `SearchQueryMeta` 增加 `mode: 'vocabulary' | 'raw'`；原文模式的 `candidates` / `tokens` 为空数组，`normalizedByWanakana=false`。
- `SearchService` 增加 `searchRaw(query)`；`searchAny()` 保持词汇搜索语义，WHERE 增加 `lt.lang='ja'`。
- 两种搜索不得共享候选数组、不得把原文命中塞进 `buildSearchCandidates()`、不得为原文命中补 token。

### R6 搜索页双模式

- 默认进入「词汇搜索」；提供「词汇搜索 / 原文搜索」切换，保持现有页面布局与结果列表结构。
- 词汇模式：保留 `normalizeJapaneseInput()`、WanaKana 输入归一化、`buildSearchCandidates()` 与现有召回/排序；不新增日文字符或罗马音输入限制。
- 原文模式：输入直接使用用户原始字符串（仅 trim），不做 WanaKana / 罗马音 / 语种转换；允许任意语言、任意文字与完整歌词片段。
- 原文模式 placeholder 与提示随模式切换；词汇模式空结果时提供“切换到原文搜索”的引导。
- 搜索历史使用新 key `okashi:search-history:v2`，条目为 `{ word, mode }`；不迁移旧 `string[]`；按当前模式展示、按 `(mode, word)` 去重；清空只清当前模式。
- 切换模式时清空结果 / `queryMeta` / `hasSearched`，保留用户输入原文，不自动重跑；不持久化上次模式（每次启动回词汇搜索）。
- 原文命中在没有 tokens 时必须能正常展示、高亮、点击定位播放；`SongHitsCard` 优先使用 `matches` 渲染高亮片段，没有 matches 时回落 `rawText`。
- Anki 按钮在命中无 tokens 时隐藏（包括播放队列里的原文命中）；「入队播放」、播放队列、音频 / 视频定位保持。
- 原文模式查询信息条显示“原文搜索 · 字面连续匹配”，不显示“原形 / 读音 / 词性”。

### R7 设置页官方词典口径

- `packages/jp-nlp/src/dict-catalog.ts` 的六项 catalog 与底层安装机制保留；官方设置页只展示四套日语词典：IPADIC、IPADIC NEologd、UniDic、SudachiDict。
- `GET /api/tokenizer-dictionaries` 默认 `scope=official`，只返回四套日语词典；分词调试页显式 `scope=all`，继续看到六项。
- `scope` 过滤必须发生在数据层 / API 层（`getDictionaryStatus`），不得只在 CSS 或模板里隐藏。
- 设置页组件只渲染官方项；删除“其他语言”分组；帮助文案改为“官方只提供日语分词词典；其他语言请使用原文搜索”。
- `POST /download` 与 `POST /remove` 继续接受 catalog 中任意已知 id（开发者 / 社区扩展面）；`POST /select` 仍只接受四套日语词典。
- 不自动删除已安装的 ko-dic / CC-CEDICT 目录；它们不出现在官方设置页，也不参与官方索引。
- `scripts/fetch-lindera-dicts.mts` 默认只装四套日语词典；`--all` 才装全部六套；文档注明多语言词典属于开发 / 社区工具，不是官方产品承诺。
- 不删除 Lindera 底层多语言分析代码、`en-tokenizer`、词典定义或通用安装 API。

### R8 回归与性能

- 索引测试覆盖：日语真实 token；zh/ko/en 原文入库 + 零 token；未知语言只存原文；日语歌纯汉字行路由 ja；日拉混排；译文行零 token；字幕正文/译文/时间戳/`end_sec` 不变；缺全部日语词典；旧 ko 缓存不被读取 / 不写新缓存；远程投影。
- 搜索测试覆盖：词汇 golden 不变；动词变形、罗马音、汉字/假名/片假名跨形召回不变；原文搜索命中 zh/ko/en/ja、词/片段/整句；`%` / `_` 字面；ASCII 大小写；NFC/NFD 差异；空查询/空格/标点/emoji；译文行不命中；无 token 的展示、高亮、播放定位；音频/视频；队列。
- 设置测试覆盖：默认 official 四项；`scope=all` 六项；下载/安装/校验/删除；旧非日语目录保留；调试页仍能看到六项。
- `pnpm check:search-recall` 的日语词汇 golden 必须保持不变；不得为通过而修改 golden。
- 原文搜索性能：10 万行夹具 p95 < 100ms；若真实 7.7 万行曲库超过门槛，记录证据后单独决策，不在本任务引入 FTS5。
- 必须跑：`pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm check:subtitle-pairing`、`pnpm --filter @okashi/desktop build`；改索引后在打包产物或临时夹具上验证增量 + 重建 + 取消重建。

### R9 文档、ADR 与版本

- `PRODUCT.md`：明确本地优先日语学习工具；官方能力 = 日语词根级搜索 / 形态素分析 / 假名注音 / 罗马音 / 逐词学习 + 全语言原文搜索与播放；非日语 NLP 非官方承诺。
- `README.md`：更新 jp-nlp 描述（官方日语 NLP + 全语言原文搜索）、`song_lyrics` / `lyric_tokens` 说明、词典说明。
- `packages/search/README.md`：新增词汇搜索 / 原文搜索两节，写清 `instr()`、`%` / `_`、大小写、NFC/NFD、译文排除、`tokens: []` + `matches`、错误模型、无 NLP 依赖。
- `docs/glossary.md` 与 `CONTEXT.md`：新增“词汇搜索 / 原文搜索 / 原文命中范围 / 官方 NLP 语种 / 非官方 NLP 能力”等术语，并与既有“搜索命中 / 歌词文字 / 语种路由”区分。
- 新增 `docs/adr/0054-ja-only-nlp-and-raw-search.md`，记录官方 NLP 收敛、原文搜索、缓存策略、无兼容层的取舍。
- 新增 `change-log/0.62.0.md`；root 与 `apps/desktop/package.json` 版本升到 `0.62.0`。
- 历史 ADR / change-log / 归档任务不改。

## Acceptance Criteria

- [ ] AC1 产品文档与 README 已改为“官方日语 NLP + 全语言原文搜索”；不再声称官方支持完整韩语/中文 NLP。
- [ ] AC2 中文、韩语、英语、未知语言歌词：`song_lyrics.original_text` 正常入库，`lyric_tokens` 零行。
- [ ] AC3 日语歌词正常生成真实日语 tokens；日语歌中的纯汉字行继续路由 ja；含假名的日拉混排行仍走 ja。
- [ ] AC4 日语歌中的纯拉丁行路由 en，只存原文、零 token；不生成 `pos='unknown'` 兜底。
- [ ] AC5 译文行保留在 `song_lyrics`、零 token；字幕正文/译文/时间戳/`end_sec` 规则无回归。
- [ ] AC6 旧 ko 缓存被 seed 后执行 index：不读取旧缓存、不写新缓存、不写非日语 token；旧非日语 token 不被词汇搜索返回。
- [ ] AC7 缺失全部日语词典：原文搜索正常；日语 token 仍按现有缺词典安全策略降级。
- [ ] AC8 日语词汇搜索 golden 全绿；动词变形、罗马音、汉字/假名/片假名跨形召回不变。
- [ ] AC9 原文搜索可命中中文、韩语、英语、日语及其他文字；可命中单词、片段、完整句子。
- [ ] AC10 原文搜索 `%` / `_` 按普通字符；ASCII 大小写不敏感；NFC/NFD 按不同字面文本；空/纯空白返回空；emoji 与 astral 字符偏移正确。
- [ ] AC11 原文搜索不命中译文行；命中范围由 JS UTF-16 偏移驱动，多出现位置全部高亮。
- [ ] AC12 原文命中无 tokens 时：结果可展示、可高亮、可点击定位播放；音频/视频都正常；Anki 按钮隐藏；入队播放与队列正常。
- [ ] AC13 搜索页默认词汇模式；切换原文模式后输入不做 WanaKana；两模式 placeholder、空态与查询信息条正确。
- [ ] AC14 搜索历史按模式分离，新 key v2；旧历史不迁移；清空只清当前模式；同一查询在两个模式各有一条记录。
- [ ] AC15 设置页只显示四套日语词典；下载/安装/校验/删除正常；分词调试页 `scope=all` 仍显示六项；旧非日语词典目录保留。
- [ ] AC16 `pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm check:subtitle-pairing`、`pnpm --filter @okashi/desktop build` 全绿。
- [ ] AC17 原文搜索 10 万行夹具 p95 < 100ms；结果记录进 change-log。
- [ ] AC18 ADR-0054、change-log 0.62.0、版本号、术语表与产品文档全部更新。

## Constraints

- `packages/*` 不得依赖 Electron / Renderer / UI；`@okashi/search` 不引入 `@okashi/jp-nlp`（ADR-0017）。
- 业务通道 HTTP-first；renderer 只经 `apiClient.ts`；不新增 IPC 业务方法。
- 索引库只有一个连接入口（`main/services/indexDb.ts`）；写锁与两阶段入库约定保持。
- 查询失败必须抛 `SearchQueryError`，不得静默零结果。
- 不改变 DB schema；不新增表 / 列 / 迁移。
- 不把原文候选加入 `buildSearchCandidates()`；不通过补 token 实现原文搜索。
- 不删除已安装的非日语词典目录；不删除 Lindera 底层多语言能力。
- 不写旧版本兼容代码；旧派生数据通过一次 rebuild（人工步骤）清理，不自动迁移。
- 不顺手重构无关模块；不引入无 ADR 依据的抽象 / 新 package / FTS5。
- 遵守 `AGENTS.md`、`CONTEXT.md`、Trellis 规范与现有 ADR-0008/0009/0010/0017/0020/0027/0029/0030/0033/0038/0039/0052/0053。

## Risks

| 风险 | 影响 | 缓解 |
| --- | --- | --- |
| 旧 DB 中非日语 token / 缓存仍物理存在 | 误读或磁盘占用 | 三处 key/写入门禁 + `searchAny` `lang='ja'` 过滤 + 测试 seed 旧缓存；建议一次 rebuild |
| 译文行被原文搜索命中 | 违反既有规则 | 复用 core 分类 helper，不在 SQL 复制规则；测试覆盖 |
| SQLite `instr()` 偏移与 JS 不一致 | 高亮错位 | DB 只选行；ranges 在 JS 用 UTF-16 计算；emoji/astral 测试 |
| `lower()` 只折叠 ASCII | 非 ASCII 大小写不互通 | 明确写入文档与测试；v1 不做 Unicode case folding |
| NFC/NFD 不互通 | 个别输入搜不到 | 明确行为并测试；若成为真实问题再单独设计归一化 |
| 原文搜索全表扫描 | 大库卡顿 | 性能门槛 + 10 万行基准；超门槛再评估 FTS5 |
| 原文命中无 tokens 导致 Anki / 队列异常 | UI 崩溃或空卡片 | `tokens: []` + matches；Anki 无 tokens 隐藏；队列保留 |
| 设置 API 默认 official 影响调试页 | 调试页看不到 ko/zh | 调试页显式 `scope=all`；测试断言六项 |
| 切换模式时旧输入是 WanaKana 转换后的文本 | 原文搜索被隐式转换 | 保留原始输入 ref；切换时恢复原始字符串；测试 |
| `fetch:dicts` 默认改为日语四项 | 社区开发需显式 `--all` | README 与脚本 usage 说明；保留 `--all` |

## Notes

- 本任务的关键不是“新增一个搜索框”，而是把“官方 NLP 语种”与“原文文本”拆成两条互不依赖的链路。
- 旧版本没有真实用户，因此不写迁移 / 兼容层；需要干净数据时执行一次 rebuild 是唯一人工步骤。
- 原文搜索的“原文”指 `song_lyrics.original_text` 中的正文行，不是文件名、标题、艺人或译文。
- 搜索历史旧 `string[]` 直接丢弃；不是用户资产迁移问题。
- Anki 对原文命中的处理是“隐藏”而不是“空词条制卡”；这是产品边界，不是临时降级。
- 术语建议：词汇搜索（Vocabulary Search） / 原文搜索（Raw Text Search） / 原文命中范围（Raw Match Range） / 官方 NLP 语种（Official NLP Language） / 非官方 NLP 能力（Community NLP Capability）。

## References

- ADR-0008（Lindera 多语言引擎）、ADR-0009（查询双路 + 汉字变体）、ADR-0010（歌曲主语种覆写）
- ADR-0017（歌词文字判定）、ADR-0020（分词词典选择）、ADR-0027/0029/0032/0033（媒体 / 字幕 / 译文）
- ADR-0030（索引 schema 命名）、ADR-0038/0039（架构边界 / 召回单一实现）、ADR-0052（词典按需下载）
- `packages/search/README.md`、`docs/glossary.md`、`CONTEXT.md`
- `.trellis/tasks/11-04-ja-nlp-raw-search/research/` 下的实现调研
