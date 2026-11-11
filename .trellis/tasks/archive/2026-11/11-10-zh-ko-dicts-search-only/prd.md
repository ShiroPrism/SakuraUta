# 中韩分词词典回归（仅词汇搜索）

## Goal

把 Lindera 官方中韩分词词典（ko-dic、CC-CEDICT、Jieba）重新纳入桌面设置页的官方分词词典；中韩词典只服务词汇搜索，所有学习面仍只使用日语；修复现有中文拼音 ruby 泄漏；以 ADR-0057 修订 ADR-0054 的相关口径，版本 0.67.0。

## Background

- catalog、下载、校验、安装、删除机制本就保留 ko-dic / CC-CEDICT；0.62.0 的 ADR-0054 只是把官方设置页与索引 / 搜索的数据层口径收成 ja-only。
- Lindera 6.2.0 官方提供两套中文词典：CC-CEDICT（7,251,586 B）与 Jieba（13,788,270 B）；Node 绑定 README 明确支持两者。
- jieba 词典 = jieba 词频词典 + CC-CEDICT 补充拼音 / 繁简 / 释义；单级词性；字段为 `part_of_speech / chartype / pinyin / traditional / simplified / definition / char_count / first_char / last_char / freq_band`。
- 许可：两套内含的 CC-CEDICT 数据为 CC BY-SA 4.0；mecab-jieba / jieba 为 MIT。ADR-0008 记录的 CC-CEDICT 3.0 已过时。
- 现存泄漏：滚动歌词对无 token 行现场调用分析器，已安装 cc-cedict 时中文行会显示拼音 ruby。

## Requirements

### R1 官方词典范围与选择模型

- 官方分词词典扩为 7 套：日语 4 套（IPADIC / IPADIC NEologd / UniDic / SudachiDict）、中文 2 套（CC-CEDICT / Jieba）、韩语 1 套（ko-dic）。
- 中文 2 选 1：默认 CC-CEDICT；切换显示「已选择 · 待重建」，整库重建后回填生效值；首次安装当前选中词典走现有 converge 自动补 token。
- 韩语只有一套：安装即生效，不提供「选用」按钮；徽标显示「使用中」。
- 设置页按语言分三组；中文 / 韩语组明确标注「仅词汇搜索，暂不支持学习功能」。
- 删除词典保留已有 token；弹窗补充中韩语言说明。

### R2 运行时与搜索

- 安装 / 选中词典后，中韩行恢复 token 入库；`lyric_tokens.lang` 保留 `zh` / `ko`。
- 词汇搜索去掉 `lang='ja'` 过滤，匹配所有已索引语言；汉字查询保留 ADR-0009 日语双路。
- 原文搜索完全不变；词频统计仍只统计 `ja`。
- 中韩行不生成 `tokenizeFallback` 兜底 token；分析失败时跳过，不写缓存、不写 token。
- `line_token_cache` 键对 ja / zh / ko 分别使用对应词典 id，防止切换词典复用旧缓存。

### R3 学习面边界

- 中韩 token 不得出现在任何学习面：当前句学习面、滚动歌词 ruby / 罗马音、歌词元信息分词模式、词详情 / 释义、Anki 制卡、词频、单词 TTS、搜索结果 Anki。
- 中韩歌曲的学习面显示纯原文 + 「该语言仅支持词汇搜索，暂不支持学习功能」。
- 修复滚动歌词的拼音 ruby 泄漏：无 token 行 fallback 只对日语路由生效。
- 搜索结果保留内联文本 + 命中高亮；Anki 按钮仅在存在 ja token 时显示。

### R4 设置页文案

- 分组：`日语分词词典` / `中文分词词典 · 仅词汇搜索` / `韩语分词词典 · 仅词汇搜索`。
- 组级说明：「仅用于词汇搜索；分词学习、注音、释义、制卡、词频暂不支持。」
- 每项描述说明词典差异：CC-CEDICT 词典型分词、四级词性、体积较小；Jieba 词频词典分词、切分粒度不同、体积较大；ko-dic 无词形还原。
- 中文组底部署名：「中文词典数据：CC-CEDICT（CC BY-SA 4.0）；Jieba（MIT）。」
- 根除旧口径：「其他语言不做分词」「已安装的非日语词典不会出现在此列表」。

### R5 工具、文档与版本

- `pnpm fetch:dicts` 默认仍装四套日语；`--all` 变为七套。
- 新增 ADR-0057，修订 ADR-0054 的 §1 / §5；同步 `PRODUCT.md`、`CONTEXT.md`、`docs/glossary.md`、README、project-verify references。
- `change-log/0.67.0.md`；root 与 `apps/desktop/package.json` 版本升到 0.67.0。

## Acceptance Criteria

- [ ] 设置页展示 7 套词典，按日语 / 中文 / 韩语三组排列；中文与韩语组显示「仅词汇搜索」说明；中文组显示许可署名。
- [ ] 中文可在 CC-CEDICT / Jieba 之间选用；切换后显示待重建横幅；重建成功后生效值回填，横幅消失。
- [ ] 韩语词典安装后徽标为「使用中」，无「选用」按钮；删除后徽标消失。
- [ ] 安装 / 选中词典并重建后，中韩歌词在 `lyric_tokens` 中有对应 `lang` 的 token；未安装词典的语言不写 token、不写兜底 token。
- [ ] 词汇搜索能命中中文 / 韩语歌词；汉字查询仍能命中日语；原文搜索行为逐字不变；词频统计不包含中韩 token。
- [ ] 中韩歌曲的当前句学习面、滚动歌词、元信息分词模式、词详情、Anki、单词 TTS 均不可用；显示纯原文与限定说明。
- [ ] 已安装 cc-cedict 时，中文歌曲滚动歌词不再出现拼音 ruby。
- [ ] 搜索结果中韩命中显示原文 + 高亮，不显示 Anki 按钮。
- [ ] 分词调试页可见全部 7 套词典；选择 Jieba 时按 Jieba 实际分词。
- [ ] `pnpm fetch:dicts --all` 安装 7 套；默认安装 4 套日语。
- [ ] ADR-0057、PRODUCT / CONTEXT / glossary、change-log、版本号全部更新。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:search-recall`、`pnpm --filter @okashi/desktop build` 通过；索引族在打包产物上完成增量 + 重建 + 取消重建验证。

## Non-goals

- 不实现韩语词形还原 / lemma、中文学习分词、拼音学习面、中文注音 / 释义 / 制卡 / 词频。
- 不引入 FTS5、译文搜索选项、按歌曲切换词典、每语言独立开关。
- 不内置词典、不自动下载词典、不做旧版本迁移或旧非日语 token 清理。
- 不改 `song_lyrics` / `lyric_tokens` / `line_token_cache` / `song_state` schema。

## Constraints

- `packages/*` 不得依赖 Electron / Renderer / UI；跨进程规则只放 `@okashi/core`。
- 保持 ADR-0038 的索引族 / 连接 / 通道 / handler 边界；搜索召回编排仍只经 `buildSearchCandidates`。
- 搜索召回 golden 变化只允许是有意变更，且独立 commit（ADR-0039）。
- 不写旧版本兼容层；项目未发行，重建是唯一人工步骤。
- CC-CEDICT 与 Jieba 的许可署名必须出现在设置页中文组。
- 交付前不得声称官方支持完整中韩 NLP 学习。

## Notes

- 已知代价：汉字查询可能同时命中日 / 中歌曲；韩语词汇搜索为表面形级；切换中文词典需要整库重建；Jieba 词性为单级，搜索候选过滤先沿用现有日语口径观察噪音。
- 旧库可能残留 0.62.0 之前的非日语 token；去掉搜索 lang 过滤后会重新可见，建议升级后执行一次重建。
