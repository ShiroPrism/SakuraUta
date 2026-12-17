# ADR-0060: Anki 笔记类型 profile 与能力识别

- 状态：已接受（2026-11-11）
- 相关：ADR-0038（架构收敛）、ADR-0039（业务通道与设置判例）、ADR-0040（音量补偿）；任务 `11-11-anki-profile-engine`、`11-12-anki-profile-flexible-format`
- 背景证据：`.trellis/tasks/11-11-anki-profile-engine/research/anki-5mdld-template-highlight.md`、`ankiconnect-model-profile-apis.md`、`current-anki-implementation.md`

## 背景

- 制卡最初围绕 5mdld 卡组硬编码：笔记类型名、36 个字段、4 个例句槽、去重字段都写在 `ankiService.ts`；`modelNames` 找不到时还会用上游名字 `createModel` 一个简化模板，导致卡片既不是原卡组、目标词也不高亮。
- 5mdld 的真实高亮是**写卡时**把注音与 `<b>` 预埋进 `SentFuriganaN`：背面 `{{furigana:SentFuriganaN}}` + CSS `.SentFurigana b/strong` 染色；正面 `markWords()` 在实机不可见，不能作为高亮实现。
- 用户后续要支持多语言/不同作者卡组；字段命名、模板过滤器（`furigana:` / `text:` / `cloze:`）、CSS、例句槽数量都不同。公开生态没有一个被广泛采用的独立 note-type profile 文件格式（Anki 原生是 `.apkg` / CSV/TSV；Yomitan 是它自己的字段标记设置；genanki 是库内模板 JSON）。
- 项目尚未发布，无旧用户；不引入通用兼容层，但 profile 文件会被用户分享，需要版本化。

## 决策

### 1. 笔记类型 profile（schemaVersion 1）

- 新增语言中立的 `AnkiNoteTypeProfile` JSON 契约：`match`、`defaultDeck`、`roles`（word / wordReading / sentence / sentenceReading / sentenceTranslation / sentenceAudio / wordAudio / image / notes）、`highlight`（anki-furigana / html-ruby / bold / none）、`append`、`duplicate`（append / skip / allow）、`tags`、`extras`、`source`。
- profile 只描述**意图**（角色映射与写入策略），**不包含**模板 HTML/CSS；Anki 实时模型是字段名/模板/CSS 的事实来源。应用不调用 `createModel` / `updateModelTemplates` / `updateModelStyling`。
- 5mdld 是第一个内置 profile（`eggrolls-jlpt10k-v3.json`），与用户导入的 profile 走同一 schema 与同一引擎；不保留 5mdld 专用字段常量分支。

### 2. 能力识别与缺失行为

- 发现笔记类型按**字段形状**判定（`VocabKanji` + `SentKanji1..4` + `SentFurigana1..4` + `SentAudio1..4` + `SentDefSC1..4` 等）；名称正则与版本号只用于排序，不写死 `v3.5`。
- 设置为空 = 自动发现；设置非空必须精确存在。没有匹配模型时返回可行动错误（导入卡组 / 选择其他笔记类型），**绝不创建模型**。
- 旧默认 `eggrolls-JLPT10k-v3` 只作为“过期设置值”识别一次；不保留通用兼容层。

### 3. 目标词高亮的唯一写入口

- 制卡时用分词 token 的 `base`/`surface` 序列匹配目标词（支持活用形），生成 Anki 注音语法 `漢字[かんじ]` 并把目标词包 `<b>`，写入 `SentFuriganaN`；`SentKanjiN` 保持纯文本。
- 不修改用户模板/CSS；高亮颜色由卡组自己的 `.SentFurigana b/strong` 规则提供。找不到目标词仍出卡，但返回非阻断 warning。
- 通用 profile 的 `bold` 策略把 `<b>` 写入 sentence 字段；`html-ruby` 输出 `<ruby>`；`none` 不加标记。

### 4. JSON only、内置/维护者 profile 与实时校验

- profile 只支持 JSON（含 `schemaVersion`），不引入 XML；**用户侧不提供 profile 导入/导出**。内置 profile 与维护者 skill 使用同一 JSON schema；用户自定义映射从实时 note type 自动生成并存 renderer localStorage。不做远程下载/云市场。
- 内置 JSON 加载/自定义映射应用时用 TS validator 校验；不维护外部 JSON Schema。应用时用 `modelFieldNames` / `modelFieldsOnTemplates` / `modelTemplates` / `modelStyling` 做只读校验；字段漂移、模板会剥 HTML、`<b>` 被重置等情况只给 warning，不静默写错。
- 当前生效的内置/自定义映射存 renderer localStorage；每次提交前主进程重新校验。
- 5mdld 默认重复策略 `append`（写第一个空例句槽）；通用 profile 默认 `skip`，可改 `allow`，不自动假定多槽追加。
- 2026-11-11 修订：设置页删除 profile 导入/导出与 imported profile 列表；选择面为「目标牌组 Select + 目标笔记类型 Select + 映射策略 Select（内置/自定义）」；取消 make-skills profile 生成 skill 与外部 JSON Schema；profile 只作为应用内部契约。

### 5. 不做外部 profile 交换

- 2026-11-11 用户确认：取消 make-skills profile 生成 skill；删除外部 JSON Schema 与用户/外部 profile 导入导出。
- profile 只作为应用内部契约：内置 JSON 资产 + 从实时 note type 生成的自定义映射；应用不在运行时调用 LLM。

### 6. 受控字段模板（2026-11-12）

- 自定义映射可带可选 `templates: Record<字段名, 模板字符串>`；模板只认固定标记：`{word}` / `{reading}` / `{sentence}` / `{sentenceFurigana}` / `{translation}` / `{audio}` / `{pos}` / `{source}` / `{tags}`。不做 Handlebars、正则 DSL、条件或循环；未知标记与多余花括号由纯校验拒绝。
- `{sentence}` 始终是纯文本原文；`{sentenceFurigana}` 按 `highlight` 渲染（日语为注音 + 目标词高亮）。模板优先于角色默认内容；没有模板的字段仍走角色默认，保证内置 5mdld 与旧自定义映射行为不变。
- 多槽仍由 `roles.sentence` 等字段数组定义；新建只写当前槽，追加只写目标空槽关联的字段，非槽模板字段只在新建时写。
- 设置页允许把当前内置映射复制成自定义副本（`materializeProfileTemplates`，内置对象不被修改），并暴露重复处理 `skip` / `append` / `allow`；修改策略与修改映射一样生成自定义副本。
- 设置页按选中笔记类型的**全部真实字段**渲染「字段与内容」表：每行一个字段 + 内容模板；用途徽标标出语义角色/槽位、程序自动写入（词性/时间戳/留空）或「仅新建 / 未使用」。多槽字段逐字段写模板，不再用固定角色行，也不再有「其它字段」区。同词比对字段在「写入策略」中单独选择。
- 完整字段表放在「编辑字段与内容」弹窗中（搜索、固定表头、内部滚动）；设置页只保留字段数、已填写模板数、例句槽字段数和已填写字段摘要，避免 36 字段把设置页拉长。
- 模板只是字段文本的来源，不新增模板/CSS 写入 API，也不改变“Anki 实时模型是字段事实来源”的边界。

### 7. 例句内容与图片

- 段落例句复用现有例句和译文角色，支持在制卡弹窗预览并选用 Suta 完整段落及「整段意思」。不提供手工改写原文或翻译，以保留源分词、注音和目标词高亮。歌词行仍提供例句时间。
- 制卡弹窗始终保留命中行，并在命中行内用品牌文字色直接强调所选目标词；匹配口径与导出共用 `@okashi/core` 的连续 token 词典形 / 表面形匹配，不改底色、下划线或正文行高。选中的歌词行必须组成包含命中行的连续区间；行选择与段落模式都提供试听，试听范围与导出音频共用同一时间区间口径。弹窗使用单行紧凑工具栏，高度优先留给歌词列表。
- 逐句模式选择多行歌词时，原文与译文逐行以 `; ` 分隔；通过实时模板识别文本空白清除行为，在字段值中保护英文词间距、`; ` 行分隔空格与可换行位置。日语注音沿用现有语法分隔符。
- 新词卡通过单词元数据接口取得词典形读音和按词典分组的释义。弹窗默认用优先级最高的可用词典，优先预填简洁草稿，缺少草稿时预填完整文本。用户可选一部词典载入完整文本，也可编辑或粘贴释义。提交后按纯文本转义写入释义字段，追加已有笔记时保留原释义。
- 弹窗打开及目标变化时经 `/api/anki/word-lookup` 只读预查目标牌组同词笔记。明确存在且策略为 append 时隐藏释义与单词发音并显示追加槽位；槽满或 skip 提前提示并禁用提交；预查失败保持未知态，提交时 Main 仍权威复查。
- 逐句所有语义字段在填入模板前按 HTML 文本转义；外链音频未缓存时按处理器显式标记跳过例句音频并创建纯文本卡；去重查询失败不得当作无重复继续写入。
- 现有 `image` 角色和受控 `{image}` 标记支持本地视频截图。可用独立图片字段，也可与译文组合到支持 HTML 的例句字段。追加时图片随当前例句槽写入。
- 本地视频沿用 Anki 的 FFmpeg 与媒体登记流程，按所选例句的试听区间截取 MP3，写入对应的例句音频字段。截图开关只控制画面。请求与字段规则见 [Anki 制卡导出契约](../../.trellis/spec/frontend/anki-card-export-contract.md)。
- 单词发音与例句音频各有字段。新笔记的单词发音由词典形合成，映射到 `wordAudio` 角色或 `{wordAudio}` 字段模板。5mdld 使用 `VocabAudio`。追加沿用原有的单词发音。

## 后果

### 正面

- 5mdld 修复与“其他卡组接入”共用一套引擎；新增卡组主要是 profile/字段映射工作，不再改主流程代码。
- 目标词高亮按卡组原生方式呈现；不再依赖 `markWords()` 的不可见 `<strong>`。
- 不修改用户模板/CSS/字段结构；字段漂移显式暴露。
- 语言中立 schema 为后续多语言卡组留出扩展点，同时不提前实现不支持语言的分词/注音。

### 负面 / 接受

- 内置 profile JSON 需要维护 `schemaVersion`；不维护外部 JSON Schema、用户侧不导入；未知版本直接拒绝，不做静默迁移。
- 自动字段推断只是启发式；复杂模板/多槽卡组仍需用户导入 profile 或手动映射。
- AnkiConnect 对部分本地化内置模型（如中文“问答题/填空题”）的 `modelFieldNames` 会因编码问题报错，catalog 只能给空字段；这是 AnkiConnect/Anki 的限制，应用显示为空并要求用户换模型。
- 通用 `skip` 策略在发现同词笔记时不出卡；用户需要理解“不是失败，是未写入”。

### 验证

- `pnpm typecheck` / `pnpm test` / `pnpm check:architecture` / `pnpm --filter @okashi/desktop build` / `pnpm check:renderer`。
- 模板回归：`apps/desktop/tests/anki-profile-templates.test.mjs`（标记校验/渲染、5mdld 复制逐字段等价、槽位、重复策略、控制器 CRUD）。
- 真实 Anki：`apps/desktop/tests/manual-anki-e2e.mjs`（临时牌组 + 真实 5mdld note type + 本机 Okashi 单槽模型；验证 `SentFuriganaN`、`<b>`、Word/Reading/Sentences、标签、复制内置映射等价与模板改写；结束后删除笔记/牌组）。

## 备选方案与为何否决

| 方案 | 否决理由 |
| --- | --- |
| 每个卡组硬编码一条代码路径 | 字段/模板差异不可控；5mdld 已证明会随版本改名。 |
| profile 复制完整模板 HTML/CSS | 形成第二份真相、随卡组更新漂移；还有 HTML/CSS 注入与字体/媒体依赖风险。 |
| 只做字段名映射 | `{{text:}}` 会剥 HTML、`<b>` 可能被 CSS 重置、多槽/重复语义无法表达。 |
| 直接支持 Handlebars / JS 模板 | 可执行表达式带来注入与调试成本；固定标记已覆盖字段组合需求，校验也更可解释。 |
| 每个字段只能映射一个语义角色 | 无法表达“词形 + 读音同字段”“来源/标签写进任意字段”；受控模板是可组合的最小扩展。 |
| XML profile | 没有现成消费方；解析/校验成本翻倍，JSON 已是应用原生格式。 |
| 运行时让 LLM 推断 deck 字段 | 不确定、不可离线、不可审计；改为开发/社区 skill 生成静态 profile。 |
| 按牌组保存 profile | 字段属于笔记类型，一个牌组可混多种 note type；按牌组会在移动/混合时错。 |
