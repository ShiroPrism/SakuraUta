# ADR-0064: 英语完整学习面与逐语言 TTS、全局 Anki、词频

- **状态**：accepted（2026-11-17）
- **相关**：ADR-0057（中韩词典只服务搜索）、ADR-0058（TTS 连接化与在线引擎）、
  ADR-0060（Anki 笔记类型 profile）、ADR-0063（英语词形学习面与 lemma 搜索）
- **扩展**：ADR-0063 的“英语 TTS / Anki / 词频保留为后续任务”在本 ADR 落地；
  ADR-0063 的词形学习面、lemma 搜索与缩写拆词决策继续有效。

## 背景

ADR-0063 让英语进入**词形学习面**：分词、UPOS、屈折 lemma、词典查询与 lemma 搜索已经可用。
但完整学习面仍被 `FULL_LEARNING_NLP_LANGUAGE = 'ja'` 挡住：

- 英语词卡隐藏单词 / 词条 TTS 与 Anki；
- 英语行隐藏整句 TTS；
- 词频 SQL 只统计 `lang='ja'`；
- 搜索命中只有 ja token 才显示 Anki。

产品现在要求英语也能完成“听发音 → 制卡 → 看词频”的闭环。同时，TTS 设置当前是全局单引擎，
无法表达“日语用 VOICEVOX、英语用 edge-tts”这种按语言分流的配置。

另外发现一个与英语学习面直接相关的渲染缺陷：搜索结果卡片在词汇命中分支逐 token 拼接
`surface`，英语没有空格就显示成 `Learnhowtoletyougo`。这是 renderer 渲染问题，不是索引内容问题。

## 决策

### 1. 完整学习面扩为 ja / en，默认路由与日语读音拆开

- `FULL_LEARNING_NLP_LANGUAGES = ['ja', 'en']`，`isFullLearningNlpLanguage` 认 ja / en。
- 不再保留单数 `FULL_LEARNING_NLP_LANGUAGE`。
- 新增两个独立常量：
  - `DEFAULT_ROUTE_LANGUAGE = 'ja'`：indexer 的路由缺省值 / 阶段一兜底 token 语言；
  - `JAPANESE_READING_LANGUAGE = 'ja'`：注音、假名读音、ruby、罗马音等日语专用能力。
- 读路径按能力选常量：TTS / Anki / 词频 / 搜索命中制卡用完整学习面集合；读音与罗马音仍只认 ja。
- 中韩仍只写 token 服务词汇搜索，不进入完整学习面。

### 2. TTS 设置按语言独立，英语只接 edge-tts

- `tts.languages.ja` / `tts.languages.en` 各自保存 `engineId`、`speed`、`voiceByEngine`。
- 日语保留 `edge` + `voicevox`；英语只支持 `edge`。
- VOICEVOX 端口与合成缓存是共享基础设施，不按语言复制。
- `/api/tts/engines|status|voices` 与 `/api/tts/speak` 显式接收 `lang`；不根据文本猜语言。
- 离线状态按语言独立：日语 VOICEVOX 离线不影响英语 edge。
- edge 英语声音列出全部 `en-*` locale，按 locale 分组；默认优先 `en-US-AriaNeural`。
- 英语单词朗读送 `surface`，整句送原文，词典词条送 `expression`；不伪造 IPA。
- 旧全局 TTS 设置在日语槽缺失时作为一次性回退读取到 `languages.ja`；下一次写入后旧字段不再保留。

### 3. Anki 保持全局目标 + 内置卡组选择

- Anki 配置保持**语言无关**（Yomitan 语义）：全局唯一牌组 / 笔记类型 / profile；不按语言保存或自动切换。
- profile registry 支持多个**内置已映射卡组**：5mdld 是第一个，后续社区常用卡组只需增加内置 JSON；设置页提供内置卡组选择。
- 选择内置卡组时应用其 `defaultDeck` + 匹配的笔记类型 + profile；自定义映射仍从当前笔记类型实时字段生成。
- 语言只影响卡片内容：日语使用 reading / furigana；英语卡片词条 = `base`（屈折 lemma），
  例句高亮实际 `surface`，词性写 UPOS，`reading` 为空。
- `AnkiCardPayload` / `AnkiModalTarget` 不携带 `lang`；主进程只校验 profile 与实时笔记类型。
- 未配置有效 profile / 笔记类型时，提交返回可行动错误；不静默写入错误字段。
- 应用不创建 / 修改 Anki 笔记类型、模板或 CSS。

### 4. 词频按语言切换，英语实词排除 PRON / NUM

- 词频页增加日语 / 英语切换；两个语言独立榜单、独立分母、独立缓存。
- 默认日语；同一会话记住最近选择；不自动跟随当前歌曲语言。
- 英语默认实词 = `NOUN / PROPN / VERB / ADJ / ADV`；`PRON` / `NUM` 不进入默认实词口径。
- 英语名词筛选 = `NOUN + PROPN`；动词 / 形容词 / 副词分别为 `VERB` / `ADJ` / `ADV`。
- 英语隐藏平假名 / 罗马音列，`reading` 返回空字符串。
- `/api/word-stats` 增加 `lang`，缺省 `ja`；SQL 参数化语言。

### 5. 搜索命中按原文渲染

- 词汇搜索的句子渲染改为 `rawText` + token 高亮，不再拼接 token surface。
- 保留英语空格、标点、原始大小写；命中 token 仍有词级高亮。
- 该修复适用于所有语言；不重新分词、不改索引、不改搜索排序 / 分页 / 播放定位。

## 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| 保留 `FULL_LEARNING_NLP_LANGUAGE='ja'`，英语在调用点特判 | 会产生第二份学习面口径；indexer 的默认路由也会继续被误用。 |
| 继续全局单引擎 TTS，英语通过切换全局引擎实现 | 日语 / 英语无法同时保持各自引擎与声音；切换会破坏另一语言的配置。 |
| 英语 TTS 也接 VOICEVOX | VOICEVOX 是日语引擎；英语需要英语声线，当前只有 edge 是零安装可行项。 |
| 按语言自动切换 Anki 目标 | Anki 配置本身语言无关；Yomitan 也只有一套全局 deck/model。按语言切换会把“内置卡组选择”误建成语言分支，增加配置面。 |
| 自动把英语写入 5mdld 的 `VocabKanji` / `SentFurigana` 字段 | 字段语义与模板都是日语专用；用户必须显式选择适合英语的内置卡组或自定义映射。 |
| 英语词频包含 `PRON` / `NUM` | 人称代词与数词会占据榜首，学习价值低。 |
| 日语 / 英语词频合并成一个榜单 | 词性体系与频次不可比，分母也没有意义。 |
| 搜索卡片继续拼接 token，靠插入空格修补 | 无法保留标点、大小写与缩写；原文就在手里，应直接渲染 `rawText`。 |
| 用重建索引修复搜索空格 | 根因在 renderer 渲染，重建不会改变 token 拼接行为。 |

## 后果

### 正面

- 英语具备与日语同形的“听、卡、词频”学习闭环；中韩边界不变。
- TTS 配置可以同时保留日语 VOICEVOX 与英语 edge，不再互斥。
- Anki 保持 Yomitan 式单套全局配置；5mdld 等内置卡组可直接选用，新增社区卡组只需加 profile JSON。
- 英语不依赖猜测的第三方卡组；用户可接任意已有英语笔记类型并保存为自定义映射。
- 词频语言与 POS 口径显式化，英语榜单不被代词 / 数词刷屏。
- 搜索命中回到原文渲染，所有语言的空格与标点都不会再被 token 拼接吃掉。

### 代价 / 已知边界

- 日语 5mdld 与英语不同笔记类型不能同时自动待命；切换语言若使用不同卡组，需要像 Yomitan 一样手动切换全局笔记类型。
- 英语没有默认内置英语卡组；首次使用需选择合适的内置卡组或配置自定义映射。
- edge-tts 是非官方在线端点；英语声音与合成受网络、限流与端点变更影响。
- 英语词频把专有名词计入名词；与日语“固有名詞”口径一致，但可能带来人名 / 地名噪声。
- 搜索结果会重新显示日语原文标点；这是原文渲染的正确结果，不是回归。
- 旧 TTS 配置需要一次性迁移；Anki 继续保持旧的全局牌组 / 笔记类型键，不新增 per-language 键。
- 无数据库 schema 变更；英语 token 已在 0.74 写入。若曲库建于 0.74 之前，仍需一次重建。

## 验证

- `pnpm typecheck` / `pnpm test` / `pnpm check:architecture` / `pnpm check:search-recall`。
- `pnpm --filter @okashi/desktop build`。
- 桌面实机：英语搜索空格、英语单词 / 整句 TTS、英语 Anki 弹窗、英语词频、语音逐语言设置切换、Anki 内置卡组选择。
- 日语回归：5mdld 制卡、日语 TTS、日语词频、日语搜索渲染。
- 中韩回归：词卡不显示 TTS / Anki，词频不混入。

## 术语

- **逐语言 TTS 配置（Per-language TTS Settings）**：每种语言独立的引擎、声音、语速；共享 VOICEVOX 端口与缓存。
- **英语 Anki 通用映射（English Generic Anki Mapping）**：从实时笔记类型字段生成的 Word / Sentence / Translation / Audio 角色映射；5mdld 等内置卡组可另选，英语默认没有专用内置卡组。
- **词频语言（Word Stats Language）**：词频榜单的语言维度；与歌曲路由语种分开，用户显式选择。
