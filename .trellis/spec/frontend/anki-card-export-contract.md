# Anki 制卡导出契约

## 1. 适用范围

歌词与字幕制卡共用 `AnkiCardDialog.vue` 和 Main 的 Anki 服务。现有牌组、字段映射与模型模板的职责见 ADR-0060。

## 2. 接口

- `POST /api/anki/cards` 接收 `AnkiCardPayload`，返回 `AnkiSubmitResult`。
- `POST /api/anki/profile/validate` 按实时 Anki note type 核对字段与模板，可返回 `templateCapabilities.stripsHtmlTextWhitespace`。

## 3. 文本字段契约

- 逐句模式下，选中的非空歌词行与非空译文行分别使用 `; `（英文分号加空格）连接；仅选一行或只有一个非空译文时不补分隔符。段落模式直接使用 `paragraphDraft`，不套逐句分隔符。日语读法字段使用 NLP 的 `buildAnkiSentenceText` 负责注音和高亮。
- Main 读取实时卡片模板，识别会清除 HTML 文本空白的写法。对该能力的模型，用 `&nbsp;<wbr>` 保留拉丁文与相邻标点之间的原有词间空格，以及 `; ` 行分隔符后的空格（即使两侧均为 CJK）。Anki 注音所需的 ASCII 分隔符独立保留。
- 词间空格保护在渲染字段内容模板前完成。配置档中的固定文本和实时 Anki 模板由各自作者决定。
- 所有字段文本先按 HTML 实体转义：逐句原文、译文、词条、读音、词性、来源与独立单词释义不得把歌词或词典中的标签、`&` 当作 HTML；注音/高亮/图片/音频标记仍为受控 HTML。
- 单词元数据通过 `/api/word-detail?base=…&lang=…` 单次取得：`VocabFurigana`（或 wordReading 字段）使用词典形读音，活用形无法唯一确定词典形读音时留空；`wordAudio` 的合成文本同理，但无法确定时回退词典形本身。`previewGlosses` 按行拼为独立释义，经转义与换行转换写入 `profile.extras.definitionField`。
- 新词笔记必须带单词释义：目标 profile 声明 `extras.definitionField` 时，新笔记缺少可用释义或实时模型缺少该字段返回 `status: 'error'`、`code: 'anki_word_definition_unavailable'`，在切音频、登记媒体与写卡前拒绝；跳过重复笔记或追加已有笔记不要求也不覆盖既有释义。
- 段落选择按制卡目标 `songId` 加载既有 Suta 语法结果。只选择已经对齐并且源行能按时间和文本唯一对应、且在展示歌词中连续的段落。重叠段落保留来源块偏好与用户选项。
- 段落模式只读展示所选 Suta 段落的原文与整段意思，不提供手工改写。需要调整例句范围时退回逐句选择。
- `paragraphDraft?: { blockId: string; text: string; translation: string }` 携带所选段落快照。前端按 Suta `sourceOrder` 提交 `selectedLines`，使原文与源分词保持同一顺序；Main 继续按 core 的 `joinSegmentTexts` 生成源行比较口径，仅当 `text` 与该结果一致时复用源分词，避免错位注音或高亮。

### 选行与试听

- 命中行始终是选择锚点，其复选框禁用且不能取消。选中的歌词行必须组成包含命中行的连续区间，不允许空洞。
- 命中行在弹窗中高亮所选目标词：与导出共用 `@okashi/core` 的连续 token 匹配（优先 `base` 拼接，全部未命中时回退 `surface` 拼接），再由 `pronunciationSource.surface` / `baseForm` 精确子串兜底。只修饰命中行，目标词仅使用 `bg-transparent text-[var(--ok-brand-text)]` 改变文字颜色，保持 `16px / 26px` 行高，不加底色、下划线或额外内边距。
- 点击区间外的歌词行会包含它与命中行之间的全部行。点击区间内命中行某一侧的已选行，会把该侧收缩到该行内侧。工具栏只保留「仅命中」用于恢复单行锚点，不再提供按 ±N 行快速扩选。
- 行模式提供试听所选连续区间的按钮，段落模式提供试听完整段落的按钮。试听范围与导出例句音频共用 `getAnkiAudioRange` 口径。
- 试听复用既有 shadow（音频）或 video（视频）试听通道，不新增播放器。再次点击停止；切换选择、切换段落、打开单词发音试听、提交或关闭弹窗时，只停止本弹窗发起的试听 key。
- 弹窗使用单行紧凑工具栏、紧凑歌词行距与最大可用高度，非歌词区域保持紧凑，让歌词列表占据主体滚动区。

### 单词发音

- 可选的 `wordAudio: { language, text }` 使用目标词元自己的语言和词典形。日语优先使用确定的词典形读音，读音不确定时以词典形为合成文本。试听通过既有 `POST /api/tts/speak`，请求带 `purpose: 'anki-word'`。试听和导出共用语音设置及缓存。
- 单词发音角色与模板标记为 `wordAudio` 和 `{wordAudio}`。5mdld 使用实时笔记类型中可播放的 `VocabAudio`。例句音频继续使用 `{audio}`。Main 登记音频后按媒体服务返回的实际文件名写入。
- 单词发音只随新笔记写入。追加时写例句槽，保留原笔记的单词发音。跳过重复笔记时无需合成或登记媒体。
- Edge 暂时性故障采用有限退避重试。合成或登记失败时保留卡片与例句媒体并提示单词发音缺失。若配置了 VOICEVOX 但引擎不可达，制卡保留在弹窗中，可先启动引擎再重试，也可取消附上单词发音。

### 视频截图

- `videoStillTimeSec?: number` 是当前例句要附上的本地视频帧时间，单位秒。弹窗锁定命中行后取其起止时间的中值。Main 通过 `songId` 解析索引中的本地视频源。
- 图片走 AnkiConnect 媒体登记。独立 `image` 字段或受控 `{image}` 标记引用 Anki 实际返回的文件名。与例句同槽的映射用于追加。取消附图的追加保留已有的独立图片字段。
- 对本地视频，允许当前笔记类型只有文本字段或用户取消附图。音频条目继续执行源音频切片规则。

## 4. 校验和结果

| 情况 | 结果 |
| --- | --- |
| 正常保存、追加、跳过同词笔记 | HTTP 200 与对应的 `status` |
| AnkiConnect 不可用或其他预期领域错误 | HTTP 200，`status: 'error'` |
| JSON 或请求形状无效 | HTTP 400 |
| 非预期服务异常 | HTTP 500 |
| 段落块 ID 为空或超过 128 字符，原文为空，任一文本超过 4000 字符 | HTTP 400 |
| 截图秒数不是有限非负数字 | HTTP 400 |
| 所请求的截图缺少可用视频源、字段或成功的媒体登记 | HTTP 200，`status: 'error'`；弹窗保留本次内容 |
| 单词发音请求的语言无效，或文本为空、超限 | HTTP 400 |
| `wordDefinition` 不是字符串或超过 4000 字符 | HTTP 400 |
| 新词 profile 声明 `definitionField`，但模型缺该字段或未找到单词释义 | HTTP 200，`status: 'error'`，`code: 'anki_word_definition_unavailable'`，不切音频、不登记媒体、不写笔记 |
| 去重查询失败（`findNotes`/`notesInfo` 异常） | HTTP 200，`status: 'error'`，`code: 'anki_duplicate_lookup_failed'`，不得继续按“无重复”写入 |
| 新笔记需要单词发音，且配置的 VOICEVOX 不可达 | HTTP 200，`status: 'error'`，`code: 'anki_word_voicevox_offline'`，弹窗保留本次内容 |
| 追加目标槽内任一例句字段同时承载单词发音（角色映射或 `{wordAudio}` 标记） | HTTP 200，`status: 'error'`，`code: 'anki_word_audio_field_conflict'`，在任何媒体写入前拒绝 |
| 可选单词发音合成或登记失败 | 保存其他正常内容，并显示单词发音提示 |

## 5. 验收样例

- 通用字段的英文原文与译文含普通词间空格，逗号和句号沿用源文本。
- 5mdld 新词卡自动写入独立释义；新建词找不到释义时弹窗给出提示并阻止写入，已有同词笔记追加例句保留原释义。
- 活用形词条（如 `掻き鳴らせ` 命中 `掻き鳴らす`）的 `VocabFurigana` 使用词典形读音；读音不唯一时不写错误读音。歌词含 `<`、`>`、`&` 时按纯文本显示。
- 逐句模式选择多行歌词时，原文、读法、译文以及会清除空白字符的 5mdld 字段均以 `; ` 区分每行；启用空白保护时存储值中的分号后空格可编码为 `&nbsp;<wbr>`，渲染结果仍是 `; `。
- 5mdld 的译文字段经模板清除空白后，英文词仍可分辨并换行。日语目标词在读法字段按卡片模板规则显示注音和高亮。
- 已对齐的 Suta 段落只读展示完整原文与整段意思，选中后写入同一例句槽；目标词在 Anki 中保留注音与高亮，音频来自原始源行。
- 弹窗无法取消命中行，任意点选后选区都保持连续。行模式和段落模式都可试听，再次点击停止，关闭弹窗不会留下仍在播放的弹窗试听。
- 为本地视频配置可渲染的图片字段后，制卡弹窗默认附图，笔记预览可显示目标字幕行对应画面。关闭附图后可以提交文字例句。
- 从 `食べた` 制作 `食べる` 的新卡时可试听 `たべる`，勾选时写入单词发音。给已有笔记追加下一条例句时，`VocabAudio` 保持原值。

## 6. 回归断言

- `anki-profile.test.mjs` 检查普通字段、字段内容模板、实时模型能力、默认和追加字段内容。
- `anki-furigana.test.ts` 检查英文词间空格、`; ` 行分隔空格及日语注音所需分隔符。
- `lyric-text.test.ts` 与 `anki-hit-highlight.test.mjs` 检查命中行目标词的活用形、多 token、重复出现、子串兜底与弹窗只高亮命中行。
- `anki-word-audio-ui.test.mjs` 检查词典形读音、独立释义、缺失提示与弹窗接线；`anki-word-audio.test.mjs` 检查缺释义拒绝、外链未缓存纯文本卡与去重查询失败拒绝；`anki-profile.test.mjs` 检查释义字段与 HTML 实体转义。
- `anki-paragraph-*.test.mjs` 检查重叠与重复行、只读段落展示、源行顺序、注音与高亮保留及追加字段。
- `anki-lyric-selection.test.mjs` 与 `anki-selection-preview.test.mjs` 检查命中行锁定、连续选区、精简工具栏布局、行/段落试听接线、视频试听 key 与四语文案。
- 视频回归检查命中行取帧优先、首次保留行回退、远端来源拒绝、同槽图片引用、登记与写卡错误时的清理。FFmpeg 取帧使用本地生成且已知颜色发生变化的视频进行实测。
- 单词发音回归覆盖词典形读音、试听和取消、5mdld 字段与例句音频分离、暂时性故障重试、VOICEVOX 离线引导、已有单词发音保留及写卡失败时的媒体清理。
- 实际 Anki 卡片测试使用临时牌组。手动验证流程见 `project-verify` 的 `desktop-anki.md`。

## 7. 实现示例

- 逐句模式拼接多行例句或译文时，统一使用 `; ` 连接非空行；段落快照的 token 一致性比较仍使用 `joinSegmentTexts`，两者不得混用。
- 新词释义走 `wordDefinition` 传入 Main，Main 只把它作为纯文本格式化后写入 `definitionField`；追加路径不得携带或写入释义。
- 外链音频命中缓存时正常切片；未缓存时处理器传 `submitAnkiCard(..., { skipSentenceAudio: true })` 并追加“已跳过原曲音频切片”warning，仍创建纯文本卡。
- 命中行目标词高亮复用 core 的 `findTokenTargetRanges`，不得在 renderer 复制 base / surface 连续匹配；弹窗只对命中行渲染 `data-anki-hit-word` 分段，原文切片使用 `buildTokenHighlightSegments` / `buildHighlightSegments`，保证不拼造或丢失字符。
- 对一个已映射的英译字段，先生成可渲染的文本值，再填入当前槽的 `{translation}`。例如能保留词间空格的字段内容是 `two&nbsp;<wbr>words`。
- 段落模式直接提交候选快照并把候选源行放入 `selectedLines`，音频区间和视频截图时间仍按所选行的时间计算。
- 行选择通过纯函数 `toggleContiguousSelection` 计算；命中行始终包含在结果中，试听按钮直接使用 `selectedAudioRange` 的起止时间。
- 截图请求示例为 `{ "songId": "video:Example", "videoStillTimeSec": 1.5 }`，其余制卡字段按 `AnkiCardPayload` 提交。图片字段根据 AnkiConnect 返回的媒体名称生成 `<img src="...">`。
