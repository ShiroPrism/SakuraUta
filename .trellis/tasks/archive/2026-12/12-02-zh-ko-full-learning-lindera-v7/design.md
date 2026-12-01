# 技术设计：中韩完整学习面回归与 Lindera v7 升级

## 1. 跨包边界与单一真相约束

严格遵循根 [AGENTS.md](../../../AGENTS.md) 与 [ADR-0038](../../../docs/adr/0038-architecture-convergence.md)：

- **跨进程契约只在 `@okashi/core`**：语种范围常量、词性口径（`isContentPos` / `isRecallContentPos` / `posCategory` / `WORD_STATS_POS_HEADS`）、歌词文字判定（`isSymbolPos` / `isLyricToken`）、词频首字与语言 cohort（`normalizeWordStatsInitial` / `isWordStatsWordForLanguage`）。
- **`packages/*` 不依赖 Electron / Renderer / UI**：全部 NLP、词典隔离、索引与查询逻辑在 Node 下可直接导入单测。
- **通道与分层**：桌面业务通道保持 HTTP-first（`renderer/utils/apiClient.ts`），`main/handlers/*` 只做 transport，规则放 `main/usecases/*` 或服务层；索引族只在 worker 内执行。

## 2. 分层模块契约设计

### 2.1 `@okashi/core`

1. **`packages/core/src/nlp-scope.ts`**
   - `TOKEN_LEARNING_NLP_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const`
   - `FULL_LEARNING_NLP_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const`
   - `INDEXED_NLP_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const`
   - 保留 `DEFAULT_ROUTE_LANGUAGE = 'ja'` 与 `JAPANESE_READING_LANGUAGE = 'ja'` 原语义不变。

2. **`packages/core/src/lyric-text.ts`**
   - `SYMBOL_POS_EXACT` 增补 Jieba 标点/未知非词符号 `'x'`, `'w'`（保留既有 `ko-dic` `SY/SF/SE/SSO/SSC/SP` 及日英符号）。

3. **`packages/core/src/pos-taxonomy.ts`**
   - `WordStatsLanguage = 'ja' | 'en' | 'zh' | 'ko'`。
   - **中文 Jieba 实词口径**（排除代词 `r`、数词 `m`、助词 `u*`、连词 `c`、介词 `p`、语气 `y` 等）：
     - `noun`: `['n', 'nr', 'ns', 'nt', 'nz', 'ng', 's', 't']`
     - `verb`: `['v', 'vn', 'vd', 'vg', 'vi']`
     - `adjective`: `['a', 'ad', 'an', 'ag']`
     - `adverb`: `['d']`
     - 注意：`WORD_STATS_POS_HEADS` 匹配不能仅用盲目 `startsWith('n')` 把 `nr` 放进同时误伤以 `n` 开头的其它前缀（实际 Jieba 标签很短，`v` 也不应吞 `vn` 以外的假词性——建议 `posMatchesWordStatsFilter` 与 SQL 条件按具体语言采用精确段/精确标签匹配或安全前缀表，确保 `n` 不与无关标签混淆、`v` 不误收非动词；核实 Jieba 词性集后用精确标签集合生成 SQL `IN (...)` 或受控前缀）。
   - **韩语 `ko-dic` 实词口径**（按第一段词性匹配，复合标签取首段，如 `VV+EP` 首段为 `VV`、`XSV+EC` 按派生动词处理）：
     - `noun`: `['NNG', 'NNP', 'NNB']`
     - `verb`: `['VV', 'XSV']`（不含辅助用言 `VX`、代词 `NP`、数词 `NR`）
     - `adjective`: `['VA', 'XSA']`
     - `adverb`: `['MAG', 'MAJ']`
   - **`isRecallContentPos(pos)`**：
     - 保持现有 `ja` 与 `en` 规则完全不变（守住 `pnpm check:search-recall` 既有 golden）。
     - 增补排除中文虚词/标点：`u` 系列（`uj` / `ul` / `ug` / `ud` / `uv` / `uz` / `u`）、`y`、`p`、`c`、`e`、`o`、`x`、`w`。
     - 增补排除韩语助词/词尾/标点（复合词性全由虚词段组成或首段即 `J* / E* / VX / EP / EF / EC / ETM / ETN / SF / SE / SS / SP / SO / SW / SH / SL / SY` 的纯功能/标点 token；注意若 `VV+ETM` 已合并成单 token，首段是 `VV`，必须放行）。
   - **`posCategory(pos)`**：
     - 在现有日英精确分支之后，新增韩语世宗首段映射（`NNG/NNP/NNB/NP/NR → noun`、`VV/XSV → verb`、`VA/XSA → adjective`、`MAG/MAJ/MM → modifier`、`J*/E*/VCP/VCN/VX → function`、`SF/SE/SS/SP/SO/SW/SY/IC → other`）与中文 Jieba 标签映射（`n*/s/t/f/r/m/q → noun`、`v* → verb`、`a*/b/z → adjective`、`d → modifier`、`u*/p/c/y → function`、`x/w/e/o/g → other`）。注意 `Jieba` 的 `n` 与日/英无冲突，可用独立精确表匹配避免碰撞。

4. **`packages/core/src/word-stats.ts`**
   - `WORD_STATS_SCHEMA_VERSION = 3`（触发派生表重建）。
   - 新增 `WORD_STATS_KO_INITIALS = ['ㄱ','ㄴ','ㄷ','ㄹ','ㅁ','ㅂ','ㅅ','ㅇ','ㅈ','ㅊ','ㅋ','ㅌ','ㅍ','ㅎ'] as const`，并通过韩文音节 Unicode 拆解 `(code - 0xAC00) / 588` 提取初声索引，双辅音（`ㄲ→ㄱ, ㄸ→ㄷ, ㅃ→ㅂ, ㅆ→ㅅ, ㅉ→ㅈ`）折叠到 14 基本初声；兼容性孤立辅音 `ㄱ-ㅎ` 直接映射，其余落 `other`。
   - `normalizeWordStatsInitial(lang, word, reading)`：
     - `zh`：取带声调 `reading` 首字符去除声调音符（NFD 剥离 `\p{Diacritic}`，如 `wǒ → W`、`ü → U` 或 `V` 归 `U/other`——`ü` 在拼音首字母不会出现，若出现 `ū/ǘ` 归一化为 `U`/`Y` 等）转大写 A–Z，非 A–Z 落 `other`；
     - `ko`：取 `word` 首字符初声。
   - `isWordStatsWordForLanguage(lang, baseForm)`：
     - `zh`：含汉字（`WORD_STATS_HAN`）且不含假名与谚文（纯数字不进中文榜）；
     - `ko`：含谚文（`WORD_STATS_HANGUL`）。

---

### 2.2 `@okashi/nlp`

1. **升级 `lindera@7.2.0` 与词典资产**
   - `packages/nlp/package.json`：`"lindera": "7.2.0"`。
   - **实测步骤前置**：安装 `lindera@7.2.0` 后，先在节点脚本中检查 `node_modules/lindera` API 签名变化（`loadDictionary`, `Tokenizer`, `loadUserDictionary`, `version()`）以及下载 7 套 v7.2.0 词典压缩包实际内容与 `metadata.json`（确认 `format_version: 3` 与文件列表）。
   - `packages/nlp/src/dict-catalog.ts`：
     - `DEFAULT_ZH_DICT_KIND = 'jieba'`；
     - 更新 7 套词典的 `approxSizeBytes` 与 `sha256`，更新描述文案移除「仅用于词汇搜索」字样，标注 Jieba 为默认学习词典。
   - `packages/nlp/src/dict-install.ts`：
     - 按 v7 的 v3 格式校验（必需文件列表 + 解析 `metadata.json` 校验 `format_version >= 3`），旧版 v2 目录直接判为未安装，清理旧兼容注释。

2. **中文拼音格式化：`packages/nlp/src/chinese-pinyin.ts`**
   - 导出 `formatToneNumberPinyin(raw: string): string | undefined`：
     - 按空白拆音节，逐节将数字声调（1–5）转为带声调符号拼音（`a > o/e > i/u/ü`，`iu` 标 `u`，`ui` 标 `i`，`u:`/`v` 转 `ü`，5 轻声去数字）；
     - 保留小写归一（如实测 Jieba 输出的 `Leng3 → lěng`）；
     - 无效/`*` 输入返回 `undefined`。

3. **韩语形态层：`packages/nlp/src/korean-morphology.ts`**
   - 解析 `ko-dic` `details`：`[0]tag`, `[3]reading`, `[4]type`, `[5]first_pos`, `[6]last_pos`, `[7]expression`。
   - **原型还原函数**：
     - 若 `tag` 为代词复合（如 `NP+JKO`）且 `expression` 首段为 `.../NP/*`，取首段词干作为 `base`（如 `널` → `너`；注意排除把 `사랑` 当成变形，仅当 `type === 'Inflect'` 且首段为 `VV/VA/VX/NP` 或单 token 为 `VV/VA/VCP/VCN` 时还原）。
     - 若首段词性为 `VV / VA / VX`（单 token `VV`/`VA`/`VX`，或 `Inflect` 的 `first_pos` 为 `VV/VA/VX`，含 `VV+ETN` 名词化形如 `떨림`）：
       - 有 `expression` 时取第一段 `+` 前的词干（如 `숨기/VV/*` → `숨기`、`만나/VV/*` → `만나`、`예쁘/VA/*` → `예쁘`、`떨리/VV/*` → `떨리`）；无 `expression` 时取 `surface` 本身（如规则词干 `작`、`먹`）；
       - 拼接 `다` 得到原型（`숨기다`、`만나다`、`예쁘다`、`떨리다`、`작다`、`먹다`）。
       - 对 `VCP`（이다）或特殊固定 `expression` 做安全处理（仅在词干为纯谚文时拼 `다`）。
   - **无空白紧邻复合谓词合并**：
     - 对同一段送入 Lindera 的韩语文本 `text`，基于字节/字符偏移或递增游标 `cursor = text.indexOf(surface, cursor)` 判定两相邻 token 间是否**零空白**（`nextStart === prevEnd`）；
     - 当 `prev` 末尾词性属名词/词根（`NNG` / `XR`，或不含空格的 `NNG`）且 `next` 首段词性为派生后缀 `XSV` 或 `XSA`（无论 `next` 是单 `XSV` 还是 `XSV+EP+EC` 等 `Inflect` 组合），且二者紧邻无空白时合并为单个 `Token`：
       - `surface = prev.surface + next.surface`（如 `사랑했어요`、`전할래`）
       - `base = prev.surface + nextStem + '다'`（如 `사랑하다`、`전하다`，若 `next` 的 `expression` 首段是 `하/XSV/*` 则取 `하` + `다` → `하다`，即 `사랑하다`）
       - `pos = next.pos`（保留派生动词/形容词属性以便正确归类为动词/形容词并参与词频实词统计）
       - `reading = undefined`
       - `lang = 'ko'`
     - 独立后续词尾（如 `만났 + 습니다`、`먹 + 었 + 어요`）不与前词合并，保持词尾切分颗粒度。
   - **隐藏重复韩文 reading**：所有 `ko` token `reading: undefined`。

4. **韩语罗马音：`packages/nlp/src/korean-romanize.ts`**
   - 实现标准韩文现行罗马字转写（Revised Romanization of Korean）：
     - 分解 Hangul 音节（`0xAC00..0xD7A3`）为初声・中声・终声；
     - 处理基本连音（终声后接 `ㅇ` 初声时连音化，ㅎ 脱落等常见跨音节音变）；
     - 供 `romaji.ts` 导出 `romanizeKorean(text: string): string | undefined` 与按 token 转换。

5. **`lindera-analyzer.ts` / `furigana.ts` / `romaji.ts`**
   - `lindera-analyzer.ts`：
     - `mapChineseToken` 对 `readingRaw` 调用 `formatToneNumberPinyin`；
     - `tokenizeSourceLanguage` 对 `lang === 'ko'` 调用 `processKoreanTokens(text, rawTokens)`；
     - 核实 `analyzeForSearch` 对韩语查询走 `routed`（经韩语形态层输出原型 `base`），从而自动支持 `만나다 ↔ 만났습니다` 双向词典形召回！
   - `furigana.ts`：
     - `buildFuriganaHtml(rawText, tokens, lang?)`（或判断 `token.reading` 含假名才走 `toHiragana`，中文拼音含拉丁字母直接写入 `<rt>`，绝不进 `toHiragana`）；只有 `hasKanji && reading` 才生成 `<ruby>`（中文每个含汉字 token 上方显示声调拼音，韩语/英语不生成 `<ruby>`）。
   - `romaji.ts`：
     - 新增韩语分支：`formatKoreanLineRomaji(text)` / `buildPerTokenRomajiText(tokens, lang?)`：韩语行基于 `romanizeKorean` 实时输出，中文行不生成罗马音（返回 `undefined`）。

---

### 2.3 `@okashi/dictionary`

1. **`packages/dictionary/src/store.ts`**
   - 新增语种规范化函数 `normalizeDictionaryLanguage(raw?: string | null): 'ja' | 'en' | 'zh' | 'ko' | null`（兼容 `'jpn'/'ja'/'ja-JP'`、`'eng'/'en'/'en-US'`、`'zho'/'zh'/'cmn'/'zh-CN'`、`'kor'/'ko'/'ko-KR'` 等常见 Yomitan `sourceLanguage` 代码）。
   - `lookup(candidates: string[], options?: { sourceLanguage?: string | null })`：
     - 当传入有效 `sourceLanguage` 时，过滤 `dictionaries` 仅保留「`normalizeDictionaryLanguage(dict.source_language) === targetLang` 或 `dict.source_language` 为空/不可识别（通用）」的已启用词典；
     - 未传 `sourceLanguage` 时查全部已启用词典。
   - 新增 `setSourceLanguage(dictionaryId: string, sourceLanguage: string | null): boolean` 更新 `dictionaries.source_language`。

---

### 2.4 `@okashi/indexer` & `@okashi/search`

1. **`packages/indexer/src/batchWriter.ts`**
   - `LINE_TOKEN_KEY_PREFIX = 'lindera-v10:v11-zhko:'`（升阶使全部缓存失效并重算中韩新 token）。
2. **`packages/indexer/src/wordStats.ts` & `packages/search/src/wordStats.ts`**
   - 移除 `row.lang === 'en' ? 'en' : 'ja'` 的二元硬编码，改用受控集合验证（`ja | en | zh | ko`）按真实 `lang` 分别物化与查询四语统计表。
   - 核实 `packages/search/src/wordStats.ts` 生成 `POS` SQL 条件与 `posMatchesWordStatsFilter` 一致（从 `@okashi/core` 单一导出 SQL 条件构造或词性表，消除两份词性规则）。

---

### 2.5 `apps/desktop`（Shared · Main · Renderer）

1. **Shared 类型**
   - `apps/desktop/src/shared/types/tts.ts`：`TTS_LANGUAGES = ['ja', 'en', 'zh', 'ko'] as const`，`TTS_ENGINES_BY_LANGUAGE` 新增 `zh: ['edge']`, `ko: ['edge']`。
   - `apps/desktop/src/shared/types/wordStats.ts`：`WordStatsLanguage` 对齐 `'ja' | 'en' | 'zh' | 'ko'`。
   - `apps/desktop/src/shared/types/dictionary.ts`（或相关类型文件）：确认 `DictionaryInfo` 暴露 `sourceLanguage: string | null`。

2. **Main 服务与 Handler**
   - `workspaceConfig.ts`：`readTtsSettings` / `writeTtsSettings` 遍历 `TTS_LANGUAGES`（4 语），移除未使用的冗余列举。
   - `ttsService.ts`：`edgeEngines` 注册 `zh`（`localePrefix: 'zh-'`，按 locale 分组，`DEFAULT_EDGE_VOICES` 优先 `zh-CN-XiaoxiaoNeural`）与 `ko`（`localePrefix: 'ko-'`，分组 `'韩语'` / `locale`，默认优先 `ko-KR-SunHiNeural`）。
   - `dictionaryHandlers.ts` / `dictionaryService.ts` / `apiServer.ts`：
     - `GET /api/word-detail` 接收可选 `?lang=ja|en|zh|ko` 并透传至 `DictionaryStore.lookup(candidates, { sourceLanguage: lang })`；
     - 新增 `PATCH /api/dictionaries/:id/language`（校验 `sourceLanguage` 为 `null | 'ja' | 'en' | 'zh' | 'ko'`）调用 `setSourceLanguage`。
   - `lineTokenLookup.ts` / `metadataRomaji.ts` / `songLibraryService.ts`：
     - `readLearningLineTokenRows` 放行 `ja / en / zh / ko`；
     - `songLibraryService.ts`（`/api/song-lines`）与 `lineTokenLookup` / `tokenizeHandlers`（`/api/line-tokens`）按行语言生成：`ja` 生成假名 `<ruby>` + 日语罗马音；`zh` 生成拼音 `<ruby>` + 无罗马音；`ko` 无 `<ruby>` + 韩语 Revised Romanization；`en` 均无。
   - `ankiService.ts` & `useWordDetailPopup.ts`：
     - 中文制卡 `reading` 填带声调拼音，韩语 `reading` 填 `''`；单词朗读统一送 `surface`（日语按现有送 `reading || surface`）。
   - `usecases/wordStats.ts`：校验 `lang` 为 `ja | en | zh | ko`，支持四语 initial 规范化。

3. **Renderer 界面**
   - `utils/tokenDisplay.ts`：
     - `SYMBOL_POS_PATTERN` 纳入 `x|w`；
     - 新增 `formatPosLabel(pos, lang?)`：仅在学习面（`TokenizationPanel`、`ParagraphTokenizationView`、`LyricsMetadataPanel`、`WordDetailPopup`、`WordStatsView`）将 `zh / ko` 原始词性转为简短中文友好标签（如 `名词/动词/形容词/副词/助词/词尾/代词/数词/连词/介词`），`TokenizerView` 与原生 `tokenTitle()` tooltip 保留原始标签；
     - `showBaseForm(token)` 支持 `zh`（繁→简不同时显示）与 `ko`（活用词形与原型不同时显示）。
   - `useWordDetailPopup.ts`：`fetchWordDetail` 携带 `lang: token.lang`。
   - `WordStatsView.vue` / `WordStatsInitialPicker.vue`：顶部语种切换扩展为「日语 / 英语 / 中文 / 韩语」，对应切换 A–Z / 14 初声；当 `lang === 'zh'` 且当前有效中文词典为 `cc-cedict` 且筛选非 `all` 时展示轻量提示。
   - `TtsSettingsPanel.vue` / `SettingsVoiceSection.vue`：四语页签/选择器（日语 VOICEVOX+Edge，英/中/韩 Edge）。
   - `DictionaryManager.vue` & `useDictionaries.ts`：每本词典行增加「源语种」选择器（`通用 / 日语 / 英语 / 中文 / 韩语`），调用 `PATCH /api/dictionaries/:id/language`。
   - `TokenizerDictionaryPanel.vue`：移除「仅用于词汇搜索」旧文案，标注 Jieba 为中文默认推荐学习词典。

## 3. 风险与关键实现陷阱

1. **Lindera v7.2.0 API 与文件布局核实**：正式修改 `dict-install.ts` 前必须先装包并实测 `lindera@7.2.0` 的 `loadDictionary`、`Tokenizer`、`metadata.json` 与 7 套 v7.2.0 Release zip 内容；逐个下载并填入真实 `approxSizeBytes` 与 `sha256`。
2. **日语检索黄金集（`check:search-recall`）防漂移**：升级 `lindera@7.2.0` 后需先跑 `pnpm check:search-recall` 验证 IPADIC 日语切分是否与现有 golden 完全一致；若有上游微调差异，需逐条对比确认并在实施中显式记录。
3. **Jieba 实词 SQL 前缀安全**：Jieba 词性首字符容易碰撞（如 `n` vs `nr`/`ns` 都是名词，但 `u` vs `uj`/`ul`、或者其它单字母标签），禁止用粗粒度 `LIKE 'v%'` 盲匹以免以后引入意外标签，应基于真实 Jieba 词性表做精确匹配。
4. **`buildFuriganaHtml` 与 `toHiragana` 隔离**：严禁对中文拼音调用 `toHiragana`（虽不会改变拉丁字母，但 `buildFuriganaHtml` 必须明确按语言/注音性质分流）。
5. **韩语复合合并不能跨空格**：必须用游标追踪 `surface` 在原始行内的字符跨度，只有零间隙相邻的 `NNG/XR + XSV/XSA` 才合并。
