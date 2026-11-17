# 英语完整学习面与逐语言 TTS

## Goal

让英语进入完整学习面：逐语言 TTS 设置与 edge-tts 英语声音、英语 Anki 制卡、英语词频统计，并修复搜索结果英语句子空格丢失。

## Requirements

### A. 学习面边界

- `ja` / `en` 都进入**完整学习面**；`ko` / `zh` 仍然只写 token 服务词汇搜索。
- 跨包常量拆分为三个概念，不得继续共用单一 scalar：
  - `FULL_LEARNING_NLP_LANGUAGES = ['ja', 'en']`：完整学习能力判定；
  - `DEFAULT_ROUTE_LANGUAGE = 'ja'`：indexer 默认路由 / 兜底 token 语言；
  - `JAPANESE_READING_LANGUAGE = 'ja'`：注音、假名读音、罗马音等日语专用能力。
- 读路径按能力选择常量：词形学习、TTS、Anki、词频、搜索命中制卡等使用完整学习面集合；日语读音 / ruby / romaji 仍只使用日语专用常量。
- 所有 `ja` / `en` 判定不得在 desktop / cli / search 各写一份字面量。

### B. 逐语言 TTS

- TTS 设置改为按语言独立：每种语言有自己的 `engineId`、`speed` 与 `voiceByEngine`。
- `ja` 支持 `edge` + `voicevox`，默认沿用迁移前用户设置；`en` 只支持 `edge`，默认 `edge`。
- VOICEVOX 端口与合成缓存是共享基础设施，不按语言复制。
- edge 英语声音列出全部 `en-*` locale，按 locale 分组；默认优先 `en-US-AriaNeural`，不存在时回落第一个 `en-US`，再回落第一个英语声音。
- `/api/tts/*` 的查询与合成请求必须显式携带 `lang`；不得根据文本猜测语言。
- TTS 离线状态按语言独立：日语 VOICEVOX 离线不得把英语 edge 按钮一起置灰，反之亦然。
- 英语单词 TTS 合成文本 = 当前 `surface`；整句 = 行原文；词典词条 = `expression`（无 reading 也不伪造 IPA）。
- TTS 入口对 `ja` / `en` 开放；`ko` / `zh` 不显示朗读入口。
- 旧版全局 `tts.engineId` / `tts.speed` / `tts.voiceByEngine` 在日语槽缺失时作为一次性回退迁移到 `tts.languages.ja`；英语槽使用默认值。下一次写入后旧字段不再保留。

### C. Anki：全局目标 + 内置卡组选择

- Anki 配置保持**语言无关**（Yomitan 语义）：全局唯一牌组 / 笔记类型 / profile；不按语言保存，也不按语言自动切换。
- profile registry 支持多个**内置已映射卡组**：当前 5mdld，后续可增加社区常用的卡组 JSON；设置页提供内置卡组选择。
- 选择内置卡组时应用该 profile 的 `defaultDeck` + 匹配的笔记类型 + profile；未在实时 Anki 模型中找到匹配笔记类型时给可行动提示。
- 自定义映射仍从当前笔记类型实时字段生成；内置 / 自定义共用一个 active profile，修改字段或策略只生成自定义副本。
- 语言只影响卡片内容格式：日语使用 reading / furigana；英语词条 = `base`（屈折 lemma）、例句高亮实际 `surface`、词性写 UPOS、`reading` 为空；不影响 Anki 配置选择。
- 英语 Anki 词条 = `base`（屈折 lemma）；例句高亮实际 `surface`；词性写 UPOS；`reading` 为空；不要求日语注音字段。
- 英语未配置有效笔记类型 / profile 时，制卡入口可以打开，但提交必须返回可行动错误；不得静默写入错误字段。
- `AnkiCardPayload` / `AnkiModalTarget` 不再携带 `lang`；主进程只校验 profile 与实时笔记类型，不按语言拒绝卡片。
- 不创建 / 修改 Anki 笔记类型、模板或 CSS。
- Anki 入口对 `ja` / `en` 开放；`ko` / `zh` 不显示 Anki 入口。

### D. 英语词频

- 词频页增加语言切换：日语 / 英语；两个语言独立榜单、独立分母、独立缓存。
- 默认语言为日语；同一会话内记住用户最近一次选择；不自动跟随当前歌曲语言。
- 英语默认实词口径：`NOUN / PROPN / VERB / ADJ / ADV`；`PRON` / `NUM` 不进入默认实词口径。
- 英语词性筛选映射：名词 = `NOUN + PROPN`，动词 = `VERB`，形容词 = `ADJ`，副词 = `ADV`，全部 = 非标点 / 符号 token。
- 英语结果隐藏“平假名 / 罗马音”列；`reading` 返回空字符串，不生成罗马音。
- 词频 API 增加 `lang`，缺省 `ja` 以保持旧调用兼容；SQL 必须参数化语言，不得拼字符串。
- 词频详情弹窗把语言传给 TTS；词频没有歌词行出处，因此不显示 Anki。
- `library` / `playlist` / `media` 三种范围语义不变；`playlist` 仍是播放队列。

### E. 搜索结果空格修复

- 词汇搜索命中的句子必须按 `rawText` 渲染，保留英文单词间空格、标点与原始大小写；不得再把 token surface 直接拼接成句子。
- 命中 token 仍要有词级高亮；同一句多个命中、重复词、缩写（`don't` / `I'm`）都不得错位。
- 修复适用于 `ja` / `en` / `ko` / `zh`，但不得改变搜索命中排序、分页、Anki 目标或播放定位语义。

### F. 文档与发布

- 新增 ADR 记录英语完整学习面、逐语言 TTS、英语 Anki 通用映射与词频语言切换的取舍。
- 更新 `CONTEXT.md` / `docs/glossary.md` / `.trellis/spec/frontend/token-learning-surface.md` 中“完整学习面仍只有 ja”的过期表述。
- 行为变化写 `change-log/0.75.0.md`；只升 root 与 `apps/desktop/package.json` 的版本。

## Acceptance Criteria

- [ ] `FULL_LEARNING_NLP_LANGUAGES` 为 `['ja','en']`，`DEFAULT_ROUTE_LANGUAGE` 与 `JAPANESE_READING_LANGUAGE` 各自独立；core 单测通过。
- [ ] 英语词卡显示 TTS（单词 + 词条）；英语行的整句朗读可用；日语 TTS 行为与旧版一致；中文 / 韩语仍不显示 TTS。
- [ ] `/api/tts/engines|status|voices` 接受 `lang`，`/api/tts/speak` 接受 `lang`；日语 VOICEVOX 离线不影响英语 edge 状态。
- [ ] 设置页语音分区按语言切换；日语可选 edge / VOICEVOX，英语只显示 edge；每种语言的声音与语速独立保存。
- [ ] 英语 edge 声音包含多个 `en-*` locale；默认声音落在 `en-US-AriaNeural` 或可解释的英语回落项。
- [ ] 旧 `data/settings.json` 的全局 TTS 字段迁移到日语槽后，日语声音 / 语速 / 引擎不丢；英语槽有可用默认。
- [ ] Anki 设置只有一套全局目标；内置卡组选择列出 5mdld，并可在后续新增内置 profile 时自动出现，不需要 UI 语言分支。
- [ ] 选择内置卡组会应用其 `defaultDeck` / 匹配笔记类型 / profile；未匹配到实时模型时给可行动错误。
- [ ] 英语词卡与英语搜索命中可以进入 Anki；未配置有效 profile / 笔记类型时得到可行动错误；日语 5mdld 制卡回归不退化。
- [ ] 英语 Anki 使用通用映射时，Word = lemma、Sentence 保留原文并高亮 surface、POS = UPOS、Reading 为空。
- [ ] 词频页可切换日语 / 英语；英语默认实词不含 `PRON` / `NUM`；英语隐藏读音与罗马音列；词频缓存按语言隔离。
- [ ] `scope=media` 在英语当前歌曲下可看到英语词频；切歌后旧统计不上屏。
- [ ] 搜索结果 `Your kindness I'd yet to learn` 这类英语句子按原空格显示，`learn` 仍高亮；日语 / 中韩搜索结果不退化。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm --filter @okashi/desktop build` 全部通过。
- [ ] 桌面实机：语音语言切换、Anki 内置卡组选择、英语单词 / 整句朗读、英语 Anki 弹窗、英语词频、搜索空格冒烟通过；Anki 实机不可用时明确记录 blocked。
- [ ] 文档与 ADR 已同步；若用户曲库建于 0.74 之前，验收记录提醒执行一次重建。

## Notes

- 项目未发布，不写旧客户端兼容层；但用户已有 `data/settings.json` 与 localStorage，TTS / Anki 的用户可见配置需要一次性迁移。
- 英语 token 已在 0.74 索引路径中写入；本任务不做 schema 变更。词频变化只影响查询侧。
- 搜索结果空格丢失是 renderer 渲染缺陷，不是索引内容缺陷；不得用重新切词或重建来掩盖。
- 详细技术设计见 `design.md`，执行顺序与验证见 `implement.md`。
