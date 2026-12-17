# Anki 制卡

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 改 Anki 链路（`ankiHandlers.ts` / `ankiService.ts` / `ankiProfileService.ts` / `useAnki.ts` / `AnkiCardDialog.vue`）：领域结果一律 **200 + `AnkiSubmitResult`**（成功 / append / skip / AnkiConnect 不可达 / 数据库未就绪都是 `status` 分支），只有 400（body 非法）/ 500（未预期）非 200；`apps/desktop/tests/anki-handler.test.mjs` 钉住形状（`pnpm check:renderer` 收集）。自动化 E2E 不做（需真实 Anki + AnkiConnect + ffmpeg，环境相关；ADR-0039 决策 2/4）；真实出卡走 `apps/desktop/tests/manual-anki-e2e.mjs`，执行前取得用户同意并按临时牌组清理。
- **全局 Anki 目标 + 内置卡组选择**（ADR-0064）：Anki 配置语言无关（Yomitan 语义），全局唯一牌组 / 笔记类型 / profile；`AnkiCardPayload` / `AnkiModalTarget` 不得携带 `lang`。`builtinProfiles` registry 支持多个内置已映射卡组（当前 5mdld，后续社区卡组加 JSON）；设置页选择内置卡组时应用 `defaultDeck` + 匹配模型 + profile。英语使用同一全局目标；未配置有效 profile / 笔记类型时提交返回可行动错误，不得静默套用 5mdld。
- 本地音频条目必须生成音频例句；外链音频命中播放缓存时同样切片，未缓存时由处理器显式传 `skipSentenceAudio`，跳过原曲切片并创建带 warning 的纯文本卡。本地视频从所选歌词或段落的试听区间截取例句音轨，增益使用当前视频音量。有可用图片映射时默认附上截图，取消截图仍导出例句音频。媒体生成到 `os.tmpdir()` 下的 `okashi-anki-*` 临时目录，以 base64 `data` 经 AnkiConnect 的 `storeMediaFile` 登记，卡片字段引用返回的实际文件名。本地源文件不可用、FFmpeg 失败或媒体登记失败时校验 `status: 'error'` 且不出卡。append/add 失败时检查 best-effort `deleteMediaFile` 和临时目录清理。
- **例句回归**：在真实 Anki 预览中检查英文词间空格和日语注音。从已对齐的 Suta 段落制卡，核对弹窗只读展示段落与整段意思，以及实际例句字段保留目标词高亮、注音和正确音频区间；需要改范围时退回逐句选择。核对命中行复选框禁用且无法取消、点选外侧歌词会补全中间行、选区始终连续；行模式试听所选连续范围，段落模式试听完整段落，再次点击或切换选择/关闭弹窗会停止试听。用已知位置变色的本地视频检查命中字幕行中点画面，再核对同一例句槽的图片字段与媒体登记。关闭附图后验证同一试听区间的例句音频仍可播放。
- **单词发音回归**：用活用形命中验证试听的是词典形。开启时新词的 `VocabAudio` 引用已登记媒体，关闭时仍可制卡。追加例句验证已有发音原样保留。注入 Edge 暂时性故障和 VOICEVOX 离线，分别验证有限重试、失败后保存例句，以及启动引擎后重试或取消发音的路径。
- **制卡区间与影子跟读同口径**：起点 = 第一条选中行时间，终点由 `utils/ankiAudioRange.ts` 调用 `getDisplayLineEndTime`（自带 end > 下一行 − 0.2s > 末行 5s 兜底）；`AnkiCardModal` 用 `/api/song-lines` 的展示行做映射，`sliceAudio` 不再加前 / 后 padding。回归入口 `apps/desktop/tests/anki-audio-range.test.mjs`；改区间逻辑不要另写第二份「下一行 − 0.2」。
- **切片所听即所得**：`AnkiCardPayload.songVolumeGain` = `audio.songVolume`（`clamp(底栏主控 × 10^(歌曲补偿/20), 0, 1)`，ADR-0040 决策 5 的唯一合成）作为线性系数，ffmpeg `volume=<gain>`；`1` 不添加滤镜；`0`（静音）制卡明确报错。不要改成只传 trim 或只传主控；ADR-0040 决策 8 第三条已由 2026-11-09 修订注记反转。
- **不存在 `collection.media` 路径设置**：`AnkiCardPayload.mediaPath` 与设置项（0.64.1）已删除，旧 localStorage 键直接忽略、不迁移。媒体目录的唯一真相是 Anki —— 应用不调用 `getMediaDirPath`、不写媒体目录，也不再需要知道路径。「文件已落盘」的判据是 AnkiConnect `getMediaFilesNames` / `retrieveMediaFile` 能看到该文件；「媒体库已登记 + 待同步」由 `storeMediaFile` 保证（Anki 内部写 DB 并置 `sync_required`）。
- 验证分两层：形状回归在 `pnpm check:renderer`（stub service，不触网）；真实出卡 / 卡内可播放 / 媒体登记是**手动 E2E** —— 临时牌组 → `POST /api/anki/cards` → `notesInfo` 检查 `SentAudioN`、`getMediaFilesNames` 检查媒体 → 播放预览 → 删除笔记 / 媒体 / 牌组。该步骤写入用户真实 Anki，**执行前必须取得用户确认**（ADR-0039 决策 2/4：不做自动化 E2E）。

## 词卡制卡入口（0.65.0）

- 歌词元信息面板开启「分词」后，点词元打开词典弹窗；弹窗只有在具备 `songId + 行时间` 上下文时显示 `[Layers] 制卡`。分词调试页 / 词频统计页不显示。
- 英语词卡与搜索命中行显示 `[Layers] 制卡`（ADR-0064）；搜索命中按 `isFullLearningNlpLanguage` 显示 Anki，`ko` / `zh` 仍隐藏。英语 Word = lemma、Sentence 高亮 surface、Reading 为空、POS = UPOS；Anki 使用全局 profile，不按语言切换。
- 点制卡：词卡 `dismissWordPopup()`（`abandonInterlude`，**不恢复播放**）→ `nextTick` → Anki 弹窗；Anki 弹窗预选词元所在行；关闭 Anki 后仍暂停，用户手动恢复。
- 搜索命中行 / 播放队列卡的 Anki 按钮保留；target 不带 `lang`，组合根使用全局牌组 / 笔记类型 / profile。
- 层级：词卡遮罩 `z-[60]`、面板 `z-[70]`，覆盖底栏；底栏中心 `elementFromPoint` 应命中遮罩。
- 自动化：`TSX_TSCONFIG_PATH=apps/desktop/tsconfig.json pnpm check:playback-interlude` 覆盖「制卡 = 第六条关闭路径」与 `canCreateCard` 三要素；`node node_modules/tsx/dist/cli.mjs --test "apps/desktop/tests/metadata-romaji.test.mjs"` 覆盖词元读取。
- 实机：搜索 → 本地命中「入队播放」→ 播放面板右栏「歌词元信息」→ 分词 → 点词 → 制卡；确认音频暂停、Anki 预选行、关闭不恢复。

## 5mdld 高亮与笔记类型 profile（0.68.0）

- **目标词高亮只写在读法字段**：5mdld 背面用 `{{furigana:SentFuriganaN}}` + CSS `.SentFurigana b/strong` 染色；制卡必须把 `漢字[かんじ]` 与目标词 `<b>` 写进 `SentFuriganaN`，`SentKanjiN` 保持纯文本。不要依赖正面 `markWords()`（实机不可见），也不要改卡组模板/CSS。
- **Anki 注音字段的前置空格是卡组规则**：每个带注音的词/高亮组前必须有一个空格（`を 世界[せかい]`、`も <b>変え[かえ]</b>`、`な 瞬間[しゅんかん]`），`{{furigana:}}` 才能把 ruby 对齐到正确的 base；其余原文空白去掉。COLORS `変える` 实测：用户手动加前置空格后位置正常。`html-ruby` / `plain` / `bold` 仍保留原文空格。
- **目标词匹配走 token base/surface 序列**：支持活用形；未命中仍出卡但带「未高亮」warning。新词制卡从 `/api/word-detail?anki=1` 取得词典形读音与按优先级排列的释义来源。验证默认以首部可用词典的草稿预填，无法提取草稿时使用同部词典的完整文本，切换来源后点击「填入完整释义」才替换输入。提交后的 `wordDefinition` 写入 `VocabDefSC`，追加时保留原释义。追加例句同槽更新 `SentKanjiN / SentFuriganaN / SentDefSCN / SentAudioN`。
- **弹窗预查与状态**：打开弹窗或目标牌组/笔记类型/profile 变化时调用 `/api/anki/word-lookup`。明确 `append` 且已有词条时隐藏释义编辑与单词发音并显示追加槽位；槽满或 `skip` 提前禁用提交；`allow` 仍提供新词字段；预查失败不隐藏新词字段，提交时 Main 再次查重。手动 E2E 前先验证已有同词与新词两条弹窗路径。
- **笔记类型发现按字段形状**：`VocabKanji` + `SentKanji1..4` + `SentFurigana1..4` + `SentAudio1..4` + `SentDefSC1..4`；名称正则/版本号只排序。找不到时明确报错，**绝不 `createModel`**（伪模板既不是原卡组也不会高亮）。
- **profile 是内部数据，不是模板**：`AnkiNoteTypeProfile`（schemaVersion 1）只含角色映射、highlight/append/duplicate/tags 策略与 match 规则；不含卡片模板/CSS。内置 5mdld profile；其他 note type 的映射从实时字段自动生成、存 localStorage；**不提供用户/外部 profile 导入导出，也不维护外部 JSON Schema**。应用不调用 `createModel` / `updateModelTemplates` / `updateModelStyling`。
- **设置页选择**：目标牌组 Select（全部 `deckNames`，含 `::` 子牌组）+ 目标笔记类型 Select（全部 `modelNames`）+ 配置来源 Select（5mdld 内置/自定义）+ 同词笔记 Select（skip/append/allow）+ 添加后同步；不显示裸笔记类型文本框，也不显示导入/导出按钮。部分本地化内置模型字段读取失败时只提示换模型。
- **连接状态（0.75.1）**：设置页先显示 `未设置 / 连接中 / 未连接 / 已连接` 状态；未连接时只渲染地址、连接按钮、三步引导和 `https://docs.ankiweb.net/`、`https://apps.ankiweb.net/`、`https://ankiweb.net/shared/info/2055492159` 文档入口，目标 / 写入策略 / 字段与内容整体不渲染（不是仅置灰）。连接失败显示恢复文案，原始 `fetch failed` 收进「技术详情」；连接按钮与刷新合并，刷新 / 改地址时回到连接中并收起配置区，控件另有 `isLoading` 禁用保护。`connectionState` 由 `useAnkiProfileSettings` 单点维护；URL 变化后必须重新读取，不得沿用旧目录。旧 `foosoft.net/projects/anki-connect/` 已 404，不得再引用。
- **字段与内容弹窗**：设置页只显示字段数 / 已填写模板数 / 例句槽字段数和摘要 chips；完整字段表在「编辑字段与内容」弹窗中，必须带字段名/用途筛选、固定表头、内部滚动与空筛选态，避免 36 字段拉长设置页。字段按实时 `modelFieldNames` 全部渲染，每行一个模板；用途徽标标出角色/槽位（如「例句 1/4」）、程序自动写入（词性/时间戳/留空）或「仅新建 / 未使用」。同词比对字段在「写入策略」中单独选择。不要退回固定角色行、“其它字段”区或两个重复编辑区。
- **导入/应用前只读校验**：`modelFieldNames` / `modelFieldsOnTemplates` / `modelTemplates` / `modelStyling`；字段不在模板、`{{text:}}` 会剥 HTML、`{{cloze:}}` 不支持、`<b>` 被重置、槽位不一致都只给 warning/要求手动映射，不静默写错。每次 `POST /api/anki/cards` 前重新校验。
- **重复策略**：5mdld 默认 `append`（第一个空槽）；通用 profile 默认 `skip`（`status:'skipped'`，UI 不得按成功自动关窗），可改 `allow`。设置页可选择并会生成自定义映射。
- **自定义字段模板（0.68.0）**：profile 可选 `templates: Record<字段名, 模板>`，受控标记包含 `{word}` / `{reading}` / `{sentence}` / `{sentenceFurigana}` / `{translation}` / `{audio}` / `{image}` / `{pos}` / `{source}` / `{tags}`，未知标记和多余花括号由纯校验拒绝。`{sentenceFurigana}` 按 highlight 渲染，`{sentence}` 使用原文，`{image}` 在实际附图时生成图片引用。验证「复制为自定义映射」逐字段等价、模板改动只影响自定义副本，以及多槽追加只影响目标空槽。
- **手动 E2E**：`cd apps/desktop && node ./node_modules/tsx/dist/cli.mjs tests/manual-anki-e2e.mjs`。覆盖真实 5mdld note type 新建/追加/`SentFuriganaN`/`<b>`、复制内置映射逐字段等价、模板改写（`SentKanji1 = [{source}] {sentence}`），以及本机 `Okashi` 单槽模型的 Word/Reading/Sentences/标签；执行前需用户同意，结束后删除笔记/牌组。证据写到任务目录 `research/e2e-report.json`（可用 `ANKI_E2E_EVIDENCE` 指定）。
- **AnkiConnect 限制**：部分本地化内置模型（中文「问答题」「填空题」等）的 `modelFieldNames` 会把模型名按非 UTF-8 解码而报错；catalog 只能返回空字段。这是 AnkiConnect/Anki 侧问题，不是应用改字段的理由；UI 应显示空字段并要求换模型。
- 回归：`apps/desktop/tests/anki-note-type.test.mjs`、`anki-profile.test.mjs`、`anki-profile-handler.test.mjs`、`anki-profile-settings.test.mjs`、`anki-handler.test.mjs`（`pnpm check:renderer` 收集）；真实 Anki 证据以手动 E2E 为准。
