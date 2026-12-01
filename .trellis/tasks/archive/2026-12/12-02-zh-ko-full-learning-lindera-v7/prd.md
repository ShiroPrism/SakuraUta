# 中韩完整学习面回归与 Lindera v7 升级

## 背景与产品定位

- **双重产品定位**：除语言精学外，SakuraUta 同时服务「听非母语歌曲、结合 `.suta` 段落解析与外置 Yomitan 词典理解歌词原意」的听众。东亚无空格语系切分门槛高，即便偶有分词歧义或罕见不规则活用，词切分、词性着色、读音提示与点词查词典仍能显著降低理解门槛。
- **契约依据**：见 [ADR-0082](../../../docs/adr/0082-zh-ko-full-learning-and-lindera-v7.md)（取代 ADR-0070）、[CONTEXT.md](../../../CONTEXT.md) 与 [docs/glossary.md](../../../docs/glossary.md)。
- **零存量兼容包袱**：项目尚未对外发布，无存量用户数据，不保留 `ko/zh`「仅词汇搜索」遗留守卫、v6 旧词典目录兼容或旧配置迁移垫片。

## 需求范围

1. **Lindera v7.2.0 升级与中文默认 Jieba**
   - 将 `@okashi/nlp` 的 `lindera` 升级至 `7.2.0`，更新 7 套受管词典在 `v7.2.0` 的发布体积与 `sha256` 校验值。
   - 词典安装器按 v7 的 v3 二进制格式校验词典可用性。
   - 中文默认分词词典切换为 `jieba`（保留 `cc-cedict` 为可选备选）。
   - 升阶 `line_token_cache` 与 `word_stats` schema 版本，确保中韩旧缓存与派生表不会回灌。

2. **四语统一开放至完整学习面**
   - 日语（`ja`）、英语（`en`）、中文（`zh`）、韩语（`ko`）全部进入**词形学习面**与**完整学习面**（单行/段落分词、元信息分词模式、词性着色、外置词典查词、TTS 朗读、Anki 制卡、词频统计、搜索召回）。
   - 保持 `DEFAULT_ROUTE_LANGUAGE = 'ja'` 与 `JAPANESE_READING_LANGUAGE = 'ja'` 语义独立，不混用常量。
   - 清理前后端所有 `ko/zh` search-only 拦截逻辑及「暂不支持学习」提示文案。

3. **中文（Jieba）学习支持**
   - 中文 `base` 保持简体归一；`reading` 将数字声调拼音格式化为带声调符号拼音（如 `wo3 → wǒ`、`u:/v → ü`），无效 `*` 时为空。
   - Jieba 标点/未知非词符号（`x`、`w`）纳入 `isSymbolPos` 与展示过滤。
   - 复用「注音」全局开关显示中文汉字上方 `<ruby>` 带声调拼音；「罗马音」开关不对中文行重复渲染第二行拼音。

4. **韩语（`ko-dic`）形态还原与学习支持**
   - 新增韩语形态还原层：
     - 单词元 `VV / VA / VX`（含 `Inflect` 复合形与 `VV/VA + ETN` 名词化形）从 `expression` 提取词干补 `~다`；
     - 代词缩略从 `expression` 还原原型（如 `널 → 너`）；
     - **无空白紧邻**的 `NNG/XR + XSV/XSA` 合并为单 token 并还原为 `~하다 / ~되다` 等原型，独立后续词尾（`EF / EC / ETM`）不强吞。
   - 隐藏 `ko-dic` 与原文重复的韩文 `reading`（设为 `undefined`）；韩语罗马音（Revised Romanization）在读时实时计算（不落库），复用「罗马音」开关展示；「注音」开关不对韩语行生效。

5. **词性标签展示与 Yomitan 多语种词典隔离**
   - 落库 `Token.pos`、tooltip 与分词调试页保持引擎原始词性不变；学习表面为中文与韩语词性提供简短中文友好标签，同时统一映射到 `posCategory`（5 色 + 中性）。
   - 外置 Yomitan 词典查询支持按词元语种 `lang` 过滤匹配 `source_language`（未标注语种默认通用）；设置页「释义词典」支持手动设置每本词典的源语种（通用 / 日语 / 英语 / 中文 / 韩语）。

6. **四语 TTS、Anki、词频统计与搜索召回**
   - Edge TTS 支持 `ja / en / zh / ko`（`zh-` 默认 `zh-CN-XiaoxiaoNeural`，`ko-` 默认 `ko-KR-SunHiNeural`）；词卡单词朗读统一送 `surface`，词典词条送 `expression`，整句送原文。
   - Anki 保持单套全局配置：中文 `Reading` 填带声调拼音，韩语 `Reading` 留空，词条取 `base`、例句高亮 `surface`。
   - 词频统计支持 `ja / en / zh / ko` 四语独立榜单与语言 cohort 防线；中文按拼音首字母 `A–Z`，韩语按 14 基本初声 `ㄱ–ㅎ`（双辅音折入基本辅音）；默认实词口径排除代词、数词及助词/词尾/虚词；选中 `cc-cedict` 且查看中文实词筛选时给出轻量提示。
   - 搜索召回扩展 `isRecallContentPos` 排除中文虚词/标点与韩语助词/词尾/标点（不碰日英标签），保持 `pnpm check:search-recall` 通过，并补充中韩形态与双向原型召回回归夹具。

## 明确不做（Non-Goals）

- 不为中文 / 韩语接入 VOICEVOX（仅 `edge`）。
- 不新增独立于「注音」「罗马音」之外的中韩专属展示开关。
- 不实施阻塞性的大规模人工中韩歌词黄金集标注入门门槛（改用轻量核心回归夹具）。
- 不修改 `.suta` 容器格式（ADR-0079/0080）或 `make-skills` 仓库。

## 验收标准

- [ ] `@okashi/nlp` 升级至 `lindera@7.2.0`，7 套 v7.2.0 分词词典完成下载、sha256 回填与 v3 格式校验。
- [ ] `TOKEN_LEARNING_NLP_LANGUAGES`、`FULL_LEARNING_NLP_LANGUAGES`、`INDEXED_NLP_LANGUAGES` 均包含 `['ja', 'en', 'zh', 'ko']`，`DEFAULT_ZH_DICT_KIND === 'jieba'`；无残留 `ko/zh` search-only 拦截或旧版兼容垫片。
- [ ] 中文歌词（Jieba）输出准确单级词性与带声调拼音，`<ruby>` 注音正确、标点过滤生效、「罗马音」不重复渲染拼音。
- [ ] 韩语歌词（`ko-dic` + 形态层）正确完成谓词/形容词/名词化形 `~다` 还原、代词缩略还原及无空格紧邻 `NNG/XR + XSV/XSA` 合并；独立词尾不强吞；不展示重复韩文 `reading`；Revised Romanization 实时生成。
- [ ] 词性着色覆盖 `zh / ko`，学习面展示简短中文词性标签，tooltip 与分词调试页保留原始标签。
- [ ] Yomitan 查词按 token `lang` 隔离词典 `source_language`（未标注默认为通用），且设置页可修改每本词典的源语种。
- [ ] 设置页语音、词频统计、Anki 制卡、单行/段落分词与元信息分词模式均完整支持 `zh / ko`。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:search-recall` 与 `pnpm --filter @okashi/desktop build` 全部通过（含中韩形态与双向搜索召回新测试）。
