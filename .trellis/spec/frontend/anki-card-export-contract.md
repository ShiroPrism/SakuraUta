# Anki 制卡导出契约

## 1. 适用范围

歌词与字幕制卡共用 `AnkiCardDialog.vue` 和 Main 的 Anki 服务。现有牌组、字段映射与模型模板的职责见 ADR-0060。

## 2. 接口

- `POST /api/anki/cards` 接收 `AnkiCardPayload`，返回 `AnkiSubmitResult`。
- `POST /api/anki/word-lookup` 接收 `AnkiWordLookupRequest`，在弹窗打开或目标牌组/笔记类型/profile 变化时只读查询同词笔记与空例句槽；不写入、不登记媒体。
- `POST /api/anki/profile/validate` 按实时 Anki note type 核对字段与模板，可返回 `templateCapabilities.stripsHtmlTextWhitespace`。

## 3. 文本字段契约

- 逐句模式下，选中的非空歌词行与非空译文行分别使用 `; `（英文分号加空格）连接；仅选一行或只有一个非空译文时不补分隔符。段落模式直接使用 `paragraphDraft`，不套逐句分隔符。日语读法字段使用 NLP 的 `buildAnkiSentenceText` 负责注音和高亮。
- Main 读取实时卡片模板，识别会清除 HTML 文本空白的写法。对该能力的模型，用 `&nbsp;<wbr>` 保留拉丁文与相邻标点之间的原有词间空格，以及 `; ` 行分隔符后的空格（即使两侧均为 CJK）。Anki 注音所需的 ASCII 分隔符独立保留。
- 词间空格保护在渲染字段内容模板前完成。配置档中的固定文本和实时 Anki 模板由各自作者决定。
- 所有字段文本先按 HTML 实体转义：逐句原文、译文、词条、读音、词性、来源与独立单词释义不得把歌词或词典中的标签、`&` 当作 HTML；注音/高亮/图片/音频标记仍为受控 HTML。
- 单词元数据由 `/api/word-detail?base=…&surface=…&lang=…&anki=1` 提供。`VocabFurigana` 使用可确定的词典形读音，发音在读音不确定时朗读词典形。`ankiDefinitions` 按词典优先级返回每部有可编辑文本的词典及其简洁草稿和完整文本，优先采用词典形词头，其次采用歌词词形。
- 新建弹窗预填首部可用词典的简洁草稿，提取不到草稿时预填同一词典的完整文本。更换词典选项后，只有点击「填入完整释义」才替换编辑框。用户可修改内容或从 Yomitan 粘贴。界面区分查词失败与查不到可用文本，超出 4000 字时提示精简。提交的是编辑后的 `wordDefinition`。目标 profile 声明 `extras.definitionField` 时，空释义或模型缺少该字段会阻止新建。追加已有笔记保留原释义。
- 弹窗预查按目标牌组、笔记类型、profile 与保存的重复策略判定交互态。`append` 且已有词条有空槽时显示“将追加到例句槽 N/M”，隐藏释义编辑与单词发音等新词专用选项，提交按钮显示“追加例句”，payload 不携带 `wordDefinition`/`wordAudio`；槽位已满或 `skip` 提前显示原因并禁用提交；`allow` 仍显示“已有词条”提示与新词字段；预查失败时显示“提交时会再次检查”并保留新词字段，由 Main 提交路径最终判定。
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
- 新词释义编辑放在词头与选句工具栏之间。输入框随内容增减高度，达到视口限制后在框内滚动。填入完整释义后，焦点回到释义输入框的开头。

### 单词发音

- 可选的 `wordAudio: { language, text }` 使用目标词元自己的语言和词典形。日语优先使用确定的词典形读音，读音不确定时以词典形为合成文本。试听通过既有 `POST /api/tts/speak`，请求带 `purpose: 'anki-word'`。试听和导出共用语音设置及缓存。
- 单词发音角色与模板标记为 `wordAudio` 和 `{wordAudio}`。5mdld 使用实时笔记类型中可播放的 `VocabAudio`。例句音频继续使用 `{audio}`。Main 登记音频后按媒体服务返回的实际文件名写入。
- 单词发音只随新笔记写入。追加时写例句槽，保留原笔记的单词发音。跳过重复笔记时无需合成或登记媒体。
- Edge 暂时性故障采用有限退避重试。合成或登记失败时保留卡片与例句媒体并提示单词发音缺失。若配置了 VOICEVOX 但引擎不可达，制卡保留在弹窗中，可先启动引擎再重试，也可取消附上单词发音。

### 本地视频媒体

- `videoStillTimeSec?: number` 是当前例句要附上的本地视频帧时间，单位秒。弹窗锁定命中行后取其起止时间的中值。Main 通过 `songId` 解析索引中的本地视频源。
- 图片走 AnkiConnect 媒体登记。独立 `image` 字段或受控 `{image}` 标记引用 Anki 实际返回的文件名。与例句同槽的映射用于追加。取消附图的追加保留已有的独立图片字段。
- 本地视频用与试听共用的 `audioStartSec`、`audioEndSec` 和视频有效音量截取 MP3。按当前配置写入对应例句槽的音频字段，截图开关仅控制画面。若当前槽没有映射音频字段，保留其他制卡内容并提示配置字段。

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
| 本地视频例句音轨切片失败 | HTTP 200，`status: 'error'`，`code: 'anki_video_audio_failed'`，弹窗保留本次内容 |
| 单词发音请求的语言无效，或文本为空、超限 | HTTP 400 |
| `wordDefinition` 不是字符串或超过 4000 字符 | HTTP 400 |
| 新词 profile 声明 `definitionField`，但模型缺该字段或未填写单词释义（词典无结果或用户清空） | HTTP 200，`status: 'error'`，`code: 'anki_word_definition_unavailable'`，不切音频、不登记媒体、不写笔记 |
| 去重查询失败（`findNotes`/`notesInfo` 异常） | HTTP 200，`status: 'error'`，`code: 'anki_duplicate_lookup_failed'`，不得继续按“无重复”写入 |
| 预查 `/api/anki/word-lookup` 请求体非法 / profile 非法 | HTTP 400，不调用 service |
| 预查领域失败（AnkiConnect 不可达、模型/字段问题、查询失败） | HTTP 200，`status: 'error'`，`existing: null`，弹窗保留新词字段并在提交时复查 |
| 新笔记需要单词发音，且配置的 VOICEVOX 不可达 | HTTP 200，`status: 'error'`，`code: 'anki_word_voicevox_offline'`，弹窗保留本次内容 |
| 追加目标槽内任一例句字段同时承载单词发音（角色映射或 `{wordAudio}` 标记） | HTTP 200，`status: 'error'`，`code: 'anki_word_audio_field_conflict'`，在任何媒体写入前拒绝 |
| 可选单词发音合成或登记失败 | 保存其他正常内容，并显示单词发音提示 |

## 5. 验收样例

- 通用字段的英文原文与译文含普通词间空格，逗号和句号沿用源文本。
- 5mdld 新词卡可以改写预填释义或从选中的词典载入完整文本。即使提取不到简短草稿，只要有可编辑的释义文本就能继续。释义为空时提示填写，追加例句时保留原释义。
- 目标牌组已有同词且策略为 append 时，弹窗显示追加槽位并隐藏释义和单词发音；预查失败或稀疏竞态由提交时 Main 重新查重兜底。
- 活用形词条（如 `掻き鳴らせ` 命中 `掻き鳴らす`）的 `VocabFurigana` 使用词典形读音；读音不唯一时不写错误读音。歌词含 `<`、`>`、`&` 时按纯文本显示。
- 逐句模式选择多行歌词时，原文、读法、译文以及会清除空白字符的 5mdld 字段均以 `; ` 区分每行；启用空白保护时存储值中的分号后空格可编码为 `&nbsp;<wbr>`，渲染结果仍是 `; `。
- 5mdld 的译文字段经模板清除空白后，英文词仍可分辨并换行。日语目标词在读法字段按卡片模板规则显示注音和高亮。
- 已对齐的 Suta 段落只读展示完整原文与整段意思，选中后写入同一例句槽；目标词在 Anki 中保留注音与高亮，音频来自原始源行。
- 弹窗无法取消命中行，任意点选后选区都保持连续。行模式和段落模式都可试听，再次点击停止，关闭弹窗不会留下仍在播放的弹窗试听。
- 本地视频的例句音频与所选连续歌词行或段落的试听区间一致。关闭附图后，仍写入该例句音频。
- 从 `食べた` 制作 `食べる` 的新卡时可试听 `たべる`，勾选时写入单词发音。给已有笔记追加下一条例句时，`VocabAudio` 保持原值。

## 6. 回归断言

- `anki-profile.test.mjs` 检查普通字段、字段内容模板、实时模型能力、默认和追加字段内容。
- `anki-furigana.test.ts` 检查英文词间空格、`; ` 行分隔空格及日语注音所需分隔符。
- `lyric-text.test.ts` 与 `anki-hit-highlight.test.mjs` 检查命中行目标词的活用形、多 token、重复出现、子串兜底与弹窗只高亮命中行。
- `anki-word-audio-ui.test.mjs` 检查词典形读音、独立释义、缺失提示与弹窗接线；`anki-word-audio.test.mjs` 检查缺释义拒绝、外链未缓存纯文本卡与去重查询失败拒绝；`anki-profile.test.mjs` 检查释义字段与 HTML 实体转义。
- `anki-word-lookup.test.mjs` 检查弹窗预查服务、空槽判断、append/skip/allow 状态机、预查失败不误判及 HTTP 形状；`anki-definition-draft.test.mjs` 检查 Jitendex/OALD 释义草稿过滤词性、活用表和例句。
- `anki-paragraph-*.test.mjs` 检查重叠与重复行、只读段落展示、源行顺序、注音与高亮保留及追加字段。
- `anki-lyric-selection.test.mjs` 与 `anki-selection-preview.test.mjs` 检查命中行锁定、连续选区、精简工具栏布局、行/段落试听接线、视频试听 key 与四语文案。
- 视频回归检查命中行取帧优先、首次保留行回退、远端来源拒绝、同槽图片引用、登记与写卡错误时的清理。FFmpeg 取帧使用本地生成且已知颜色发生变化的视频进行实测。
- 单词发音回归覆盖词典形读音、试听和取消、5mdld 字段与例句音频分离、暂时性故障重试、VOICEVOX 离线引导、已有单词发音保留及写卡失败时的媒体清理。
- 实际 Anki 卡片测试使用临时牌组。手动验证流程见 `project-verify` 的 `desktop-anki.md`。

## 7. 实现示例

- 逐句模式拼接多行例句或译文时，统一使用 `; ` 连接非空行；段落快照的 token 一致性比较仍使用 `joinSegmentTexts`，两者不得混用。
- 弹窗打开时调用 `/api/anki/word-lookup` 获取 `existing` 与 `emptySlotIndex`，用 `resolveAnkiWordLookupMode` 收敛为 checking/new/append/append-full/skip/allow-existing/unknown；只有明确 append 时隐藏新词选项。提交时 Main 仍重新执行 `findDuplicateByField`，不把预查作为写入依据。
- 新词释义输入绑定 `wordDefinitionInput`，初始值来自 `ankiDefinitions` 的首个来源，用户编辑后的值以 `wordDefinition` 传入 Main。追加或跳过时保留已有释义与发音。
- 外链音频命中缓存时正常切片；未缓存时处理器传 `submitAnkiCard(..., { skipSentenceAudio: true })` 并追加“已跳过原曲音频切片”warning，仍创建纯文本卡。
- 命中行目标词高亮复用 core 的 `findTokenTargetRanges`，不得在 renderer 复制 base / surface 连续匹配；弹窗只对命中行渲染 `data-anki-hit-word` 分段，原文切片使用 `buildTokenHighlightSegments` / `buildHighlightSegments`，保证不拼造或丢失字符。
- 对一个已映射的英译字段，先生成可渲染的文本值，再填入当前槽的 `{translation}`。例如能保留词间空格的字段内容是 `two&nbsp;<wbr>words`。
- 段落模式直接提交候选快照并把候选源行放入 `selectedLines`，音频区间和视频截图时间仍按所选行的时间计算。
- 行选择通过纯函数 `toggleContiguousSelection` 计算；命中行始终包含在结果中，试听按钮直接使用 `selectedAudioRange` 的起止时间。
- 截图请求示例为 `{ "songId": "video:Example", "videoStillTimeSec": 1.5 }`，其余制卡字段按 `AnkiCardPayload` 提交。图片字段根据 AnkiConnect 返回的媒体名称生成 `<img src="...">`。
