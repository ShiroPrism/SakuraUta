# 核心包验证

> 来源：`packages/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
>
> ⚠️ 前置断言（2026-11-02）：`pnpm typecheck` / `pnpm test` 必须输出 `Scope: 10 of 11` 且各包 `Done`；出现 `No projects matched` 或 0 tests 视为 FAIL。root 脚本已修为 `--filter "@okashi/*"`。
- 至少运行 `pnpm typecheck`、`pnpm test`。
- 至少做一次 CLI 冒烟搜索。
- `core` 新增/修改纯函数（路径解析、口径判定、改名清单）：必须在 `packages/core/tests/` 有环境无关的用例（优先级矩阵、默认值、空数组语义等）。
- `search` 改动：`error-model` 用例必须绿（坏库 → 抛 `db_unavailable`；缺表 → `sql_failed`；零命中 → 正常空数组）。
- `indexer` / `cli` 改动：`pnpm dev:cli -- index` 在真实曲库上应给出 `removedSongs=0` 且库内行数不变（同源解析的判据）。
- 搜索/召回改动**必须跑 `pnpm check:search-recall`**（golden 逐位比对；权威来源是门禁与 `tests/fixtures/search-recall-golden.json`，词表在 `tests/check-search-recall.mjs`）。人类可读摘要：`可愛い / かわいい`、`痛い`、`仕込む`、`押し寄せる`、`騙す / だます`。**golden 变了绝不许改 golden 来「通过」**——唯一允许更新 golden 的场景是有意的行为改变，且独立 commit（ADR-0039 决策 5）。
- 跨语言/汉字搜索改动同样由 `pnpm check:search-recall` 覆盖（人类可读摘要：`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`，ADR-0009）；桌面端另需确认日语汉字查询的 token 展示为日语词性/读音。
- `lyric-parser` / `indexer` 字幕侧改动：跑 `pnpm check:subtitle-pairing`（合成夹具模式，环境无关）与 `pnpm check:subtitle-role-audit`（默认合成；真实样本用 `node --import tsx tests/check-subtitle-role-audit.mjs --root <dir>`，判据是 `failed=0` 且 `textZero=0`），并守 ADR-0029 / ADR-0066 口径 —— `Comment`/`Sign`/`Ruby`/`Note`/`Cmt`/`Name=Credit`/`Actor=Credit` 全排除、`Format:` 字段顺序无关、`Text` 中间/别名可定位、清洗后无 `{` 与字面 `\N`、UTF-8/UTF-16 BOM/GB18030 可解码、`Dial-CH` 等中文词元判译文、同一事件 `日文\N中文` 可拆、不同未知样式不合并、SRT 无 BOM 且多行 cue 合并、一份视频多份字幕首选序 `ja` > `scjp` > `tcjp` > `chs` > `cht` > 无后缀、语言后缀**只剥一层**（`show.5` / `show.720p` 不得误剥）。
- 歌词文字判定 / 词频统计口径改动（ADR-0017 / ADR-0064）：标点不入榜（`(` `)` `♪` `ー` `々` 不出现在实词榜与「全部」口径）与署名行不入库（`词：`/`曲：`/`编曲：` 行不进 `song_lyrics`）必须同时回归。`wordStats` 的 `lang` 必须参数化：日语口径不变；英语默认实词 = `NOUN / PROPN / VERB / ADJ / ADV`，排除 `PRON / NUM`，`reading` / `romaji` 为空，英语与日语榜单不串。
- 词频统计物化 / 首字 / 单次词（ADR-0071）：`packages/core` 的
  `normalizeWordStatsInitial` 必须覆盖 が→か、ぱ→は、ゃ→や、っ→つ、ゔ→う、片假名→平假名，
  且 き≠か、く≠か（46 音各自独立）；`posMatchesWordStatsFilter` 与旧 SQL LIKE 口径逐位一致。
  `isWordStatsWordForLanguage` 必须覆盖日语/英语/纯数字/混排词边界，且不改变
  `isLyricToken`；`lyric-parser` 要覆盖标题行窄匹配、2.5s 时间边界与「只有标题行不清空歌词」。
  `packages/indexer` 的派生表构建必须过滤标点/unknown/空 base_form、六档 pos_filter 计数正确、
  totals 的 total_songs 是歌曲并集而非 song_count 相加、重复构建幂等。
  `packages/search` 的 library 走 totals+library，playlist/media 走 by_song；
  `singleOnly` 只影响列表与 `matchedWords`，不改变 totalSongs/totalCount/totalWords；
  meta 缺失抛 `SearchQueryError('not_ready')`。至少跑 core/indexer/search 包测试。
- 分词词典字段映射 / 词性口径改动（ADR-0008/0020）：ipadic 逐字段零变化（`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます` 的 `surface`/`base`/`pos`/`reading`）；换 UniDic 后 `悲しみ` 的 base=`悲しみ`、reading=`カナシミ`（**不得互换**）；`形状詞` 类な-形容词仍进实词口径；标点在上述口径下仍不入榜。
- 改 enrich 语言可用性（`SqliteIndexerOptions.availableLanguages` / `inspectInstalledLanguages`）：缺词典语言的行不得分析、不得写 `line_token_cache`、不得写 token；en 无词典资产、恒可用；`route === null` 的纯符号行不进入 enrich；ja / zh 各按选中词典 id 探测，ko 固定 `ko-dic`（ADR-0057 / ADR-0063）；zh / ko / en 行不得写 `pos='unknown'` 的兜底 token；`pnpm --filter @okashi/indexer test` 必须绿。
- 改英语分析器 / 索引（ADR-0063）：`pnpm --filter @okashi/nlp test` 覆盖不规则屈折、clitic、歧义词、UPOS 与 query candidates；临时夹具必须有 `lang='en'` 的 `lyric_tokens`，缓存键含独立英语 engine id `wink-en-v1`；重建后英语 token 不依赖 enrich 重跑。`pnpm --filter @okashi/indexer test` 必须绿。
- 改 token 级混合语种（ADR-0072）：非英语行中的纯拉丁段必须由 `analyzeEnglish()` 产出
  `lang='en'` UPOS/lemma，日文段保持原语言；`forcedLanguage` 调试与 `analyzeForSearch()`
  保持行级不混合；`line_token_cache` 必须含 `v10-mixed` 与英语 analyzer id。至少跑
  nlp/indexer/search 包测试、`pnpm check:search-recall`，并确认日语/英语榜与纯 ja/en 回归。
- 改 `@okashi/tts` 英语 / 多语言声线（ADR-0064）：`listVoices(localePrefix)` 的 `ja-JP` / `en-` 过滤与缓存必须互不污染；`edgeLocaleFromVoice` 从 ShortName 推导 locale；英语合成不得硬编码 `ja-JP`。`pnpm --filter @okashi/tts test` 必须绿，并在桌面 worker 上实网验证一次英语合成。
- 改 `@okashi/dictionary` 导入 / 查询：Yomitan 的 `non-lemma` redirect-only 行（如 `deepest → deep`，glossary 只有 `unknown` redirect）不得作为空释义返回；`lookup` 必须过滤无 `text` / 可渲染 `structured-content` / `image` 内容的条目，且混合 glossary 仍保留。回归入口 `packages/dictionary/tests/import.test.ts`。
- 句级罗马音两条口径**刻意不同源**（ADR-0033），别为"统一"合并回一个函数：分词面板按**分词**分段（`心配して` → `shinpai shi te`）、滚动歌词按**假名单位**（`shi n pa i shi te`）；逐分词口径**不要**加 `toHiragana`。滚动歌词的罗马音行只对**含日文文字**的行产出（`containsJapaneseScript`）：纯拉丁 / 韩文行不得把原文原样再显示一遍。改任一条都**不需要重建索引**（罗马音读时计算）。
- 媒体模型改动（`media_kind` 列 / `video:` 命名空间 / 字幕表）：先 `pnpm build` 再 `pnpm typecheck`；schema 迁移是幂等 `ALTER TABLE`，但**必须提醒做一次重建**让旧库补列、视频条目落库（ADR-0027）。⚠️ 改索引库**列名/表名不需要重建**——改名由自愈迁移完成（ADR-0030）；收敛点只有 desktop 的 `indexDb` 一处。
