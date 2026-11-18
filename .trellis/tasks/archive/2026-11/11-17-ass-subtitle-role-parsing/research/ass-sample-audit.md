# ASS 样本审计

审计日期：2026-11-17。样本为作者本机 `F:\Videos` 下的 969 个 `.ass` 文件，属于本地真实样本，不是全量互联网统计。

## 1. U149 的现场

文件：

`F:\Videos\[Nekomoe kissaten&VCB-Studio] THE IDOLM@STER CINDERELLA GIRLS U149 [Ma10p_1080p]\[Nekomoe kissaten&VCB-Studio] THE IDOLM@STER CINDERELLA GIRLS U149 [01][Ma10p_1080p][x265_flac].JPSC.ass`

- 样式表包含 `Dial-JP` / `Dial-JP2` / `Dial-CH` / `Dial-CH2`。
- 13:00 附近：
  - `Dial-JP`：`さては私に一目ぼれしたロリコンね`
  - `Dial-CH`：`想必是对我一见钟情的萝莉控吧`
  - 两条的 `Start` / `End` 完全相同（`0:13:00.22` / `0:13:02.93`）。
- 两份轨道的 Start 集合有 322 个交集，说明这是稳定的双语同时间戳布局。
- 现有 `ZH_STYLE_HINT_REGEX = /CN/i`（`packages/lyric-parser/src/subtitle/style-role.ts:24`）不认 `CH`，两条都被判成 `text`；随后 `mergeSameTimestampTextLines`（`packages/lyric-parser/src/subtitle/index.ts:41`）把两条正文拼成 `日文\n中文`。
- 展示层的 `<span>` 会把换行折叠成空格；搜索入库拿到的也是混合文本。

## 2. SweetSub 为什么正常

文件：

`F:\Videos\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [01][Ma10p_1080p][x265_flac_2ac3].chs.ass`

- 样式名为 `Text - CN` / `Text - JP` / `OPCN` / `OPJP` / `EDCN` / `EDJP`。
- `CN` 命中现有规则，中文被判为 `translation`，因此不会和日文正文合并。
- 真实解析统计：正文 280、译文 280。

## 3. 编码

- 969 个样本中 123 个以 UTF-16 BOM 开头（UTF-16LE/BE），其余大多为 UTF-8 或无 BOM UTF-8。
- `packages/indexer/src/index.ts:934` 与 `apps/desktop/src/main/services/fileResolver.ts:490` 目前都用 `readFile(..., 'utf8')` 读文本。
- Node 的 `TextDecoder` 在本机支持 `utf-8` / `utf-16le` / `utf-16be` / `gb18030` / `big5` / `shift_jis`。
- 结论：解码必须在读文件边界完成，不能用 UTF-8 直接读所有 ASS。

## 4. 事件与样式表变体

- 122 个文件的事件 Format 使用 `Actor` 而不是 `Name`；现有 `resolveAssStyleRole(styleName, actorName)` 只读取 `values.get('name')`，`Name=Credit` 的署名卡排除会漏。
- 4 个文件使用 `[V4 Styles]`，6 个文件 `ScriptType: v4.00`；事件解析本身可以继续按 `Format:` 驱动，但样式表解析不能只认 `[V4+ Styles]`。
- 事件 Format 还出现 `Marked`（4 个文件）和少量畸形字段名（`Text打`、`Textext` 各 1 个）。畸形字段名可以继续记 invalid，不为它们引入容错分支。
- `Format:` 字段顺序可打乱；现有测试已锁定这一点。

## 5. 同一事件双语

- 66 个文件存在同一条 `Dialogue` 文本里用 `\N` 分隔日文与中文的情况。
- 例：樱花庄 `F:\Videos\樱花庄的宠物女孩 Sakurasou no Pet na Kanojo\字幕、弹幕\中日双语版\樱花庄的宠物女孩01.ass`

  `Dialogue: 0,0:00:17.17,0:00:21.57,*Default,...,似たような毎日をどこか退屈だと思ってた\N{\fn方正中倩简体}{\fs50}相似的每一天 总会感觉无聊`

- 现有清洗把 `\N` 变成 `\n`，但整条仍是同一个 `rawText`；展示层折叠换行，搜索仍是混合文本。
- 结论：只改样式名不够；解析层必须能识别「同一事件内的双语边界」。

## 6. 样式命名与配对

本地样本出现的语言标记形态包括：

- 中文：`CN`、`CH`、`CHS`、`CHT`、`SC`、`TC`、`ZW`、`TW`、`HK`、`OPCN`、`Dial-CH`、`Cmt-CH`、`the cn`。
- 日文：`JP`、`JPN`、`JAP`、`JA`、`OPJP`、`Dial-JP`、`DefauJP`、`HappyJP`、`SunnyJP`、`the en`（英文轨，不是日文）。
- 同族形态：`DefauJP` / `Defau`、`HappyJP` / `Happy`、`Ras - JP` / `Ras - CN`。

结论：不能只扩一个 `CN` 正则；需要「显式词元 + 同族样式 + 样式级脚本统计」的分层推断。

## 7. 同一样式混合与多译文轨

- 197 个文件出现「同一样式、同一时间戳、一条含假名、一条纯汉字」的组合；其中不少是卡拉 OK 碎片或注释，但 `Ghost.in.the.Shell.1995[sc,jp].ass` 的 `Default` 是真实对白双语例子：

  同一 `Default` 样式、同一时间戳：`ひぃ！` / `呃…！`

- 1 个明确的 JA+EN 样式文件：

  `F:\Videos\[VCB-Studio] Love Live!\[VCB-Studio] Love Live! Movie [Ma10p_1080p]\[VCB-Studio] Love Live! Movie [Ma10p_1080p][x265_flac].ass`

  同时有 `the cn`（中文对话）与 `the en`（英文对话），以及 `JP` / `CN` 的 OP/ED 歌词。若只把中文当译文，英文对话会被当正文。

该文件没有日文对白轨道；因此还需要「无日文正文」的多语言兜底：选中文主语言作 `text`、英文作 `translation` 候选，否则中英两条会在同时间戳竞争正文位。

## 8. 卡拉 OK（本期明确不处理）

- 414 个文件存在密集事件（同一秒级窗口内多个事件）；例如 BanG Dream 的 `OP_JP` / `ED_JP` 中一个音节一条事件。
- 现有解析会把这些音节各当一条文本。这是「卡拉 OK 分行」问题，不是本次「原文/译文配对」问题。
- 结论：本期不重建卡拉 OK 行，记录为已知限制，另立任务。

## 9. 依赖调研

- JASSUB 是 libass 的 WASM 渲染封装（约 5MB，LGPL 系），需要 Worker / canvas；虽然提供 `getEvents()`，但返回的是原始事件，不提供「原文/译文」语义。
- 用 JASSUB/libass 只能改善画面渲染，不能解决搜索索引需要的文本角色。
- `ass-compiler`（MIT，约 145KB）是纯 JS 结构解析器，但仍然不判语言角色；替换现有解析器不会自动解决 `CH`、同事件双语或编码问题。
- 结论：本次继续维护 `@okashi/lyric-parser` 的结构解析，只扩展语义层；不引入 libass/JASSUB/ass-compiler。

## 10. 现有代码锚点

- `packages/lyric-parser/src/subtitle/style-role.ts:24`：只认 `CN`。
- `packages/lyric-parser/src/subtitle/index.ts:41`：同时间戳 `text` 合并。
- `packages/lyric-parser/src/subtitle/ass.ts:151`：按 `Format:` 切事件。
- `packages/indexer/src/index.ts:934`：UTF-8 读字幕。
- `apps/desktop/src/main/services/fileResolver.ts:490`：UTF-8 读字幕。
- `apps/desktop/src/renderer/components/VideoPlaybackPanel.vue:116`：字幕原文 span；换行会被 HTML 空白规则折叠。

## 11. 实现后审计（2026-11-17）

用 `pnpm check:subtitle-role-audit` 与 `node --import tsx tests/check-subtitle-role-audit.mjs --root F:\Videos` 复跑 969 个真实 ASS：

- `parsed: 969`、`failed: 0`、`textZero: 0`。
- 审计判据收紧为「≥2 个汉字的整段中文短语 + 假名段」并排除已知日文行后：`mixedFiles: 0`、`mixedLines: 0`。
- 过程中发现并修复三个真实漏网：`Rubi` 注音样式未排除、裸语言样式 `jp`/`zw` 在对白文件中被误当歌词、中文样式里写纯日文行（Nagi no Asukara `zw-up`）。
- U149、SweetSub、樱花庄 01、Ghost、Love Live Movie、RoKyuBu UTF-16 均按预期分离；Revue Starlight 中文 SP、Vinland `.sc.ass` 等中文单语文件不再被误判成纯译文。
