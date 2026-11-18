# ASS 字幕原文/译文解析重构

## Goal

让 ASS 字幕中的日文原文与中文译文在解析、搜索索引、分词和视频字幕展示中稳定分离：原文进入正文轨，译文只用于展示；同一时间戳不再把两种语言拼成一条可搜索文本。

## Background

真实样本与代码证据见 `research/ass-sample-audit.md`。核心事实：

- U149 使用 `Dial-JP` / `Dial-CH`，现有规则只认样式名里的 `CN`，两条都被判成 `text` 后合并。
- SweetSub 使用 `Text - CN` / `OPCN`，因为命中 `CN` 而正常。
- 本机 969 个 ASS 中：123 个 UTF-16 BOM；122 个事件 Format 使用 `Actor`；4 个使用 `[V4 Styles]`；66 个存在同一事件 `日文\N中文`；197 个存在同一样式同时间戳的假名/纯汉字组合；414 个存在密集卡拉 OK 事件。
- 现有字幕读取路径固定按 UTF-8 读：`packages/indexer/src/index.ts:934`、`apps/desktop/src/main/services/fileResolver.ts:490`。
- 现有同时间戳合并只按 `role='text'` 合并：`packages/lyric-parser/src/subtitle/index.ts:41`。

## Requirements

### R1. 文本解码

- 新增一个字幕文本解码入口，支持 UTF-8（含 BOM）、UTF-16LE、UTF-16BE。
- 严格 UTF-8 解码失败时，尝试 GB18030；只有解码结果包含 `[Script Info]` / `[Events]` 等 ASS 结构时才接受。
- indexer 与桌面端读字幕文件时必须共用该入口，不得各自复制编码判定。
- LRC 读取行为不在本任务内改变。

### R2. ASS 结构与样式表

- `[Events]` 继续按 `Format:` 行驱动，不写死列序。
- 同时支持 `[V4+ Styles]` 与 `[V4 Styles]` 的样式表行；样式表字段同样按 `Format:` 驱动。
- 事件字段同时接受 `Name` 与 `Actor`，两者都参与 `Credit` 排除。
- `Comment` 仍排除；`Sign` / `Ruby` / `Note` / `Cmt` / `Title` / `Screen` / `Typeset` / `Staff` / `Credit` / `Logo` 的既有排除口径保留。

### R3. 样式角色推断

角色只有三种：`text`（正文）、`translation`（译文）、`excluded`（排除）。推断顺序固定：

1. 显式排除样式与 `Credit`。
2. 显式语言词元：中文 `CN` / `CH` / `CHS` / `CHT` / `SC` / `TC` / `ZW` / `TW` / `HK` / `GB` / `Big5` / `简` / `繁` / `中` / `汉` / `漢`；日文 `JP` / `JPN` / `JAP` / `JA` / `日` / `日本語`。
3. 同族样式关系：同一基名下的 `JP` 后缀与无后缀/中文后缀样式互相补足角色，例如 `DefauJP` / `Defau`、`HappyJP` / `Happy`、`Ras - JP` / `Ras - CN`。
4. 样式级脚本聚合：对整个样式的事件统计假名 / 汉字 / 拉丁字符比例；只在没有显式样式语义时作为兜底，不得退回 ADR-0029 否定的全文件「单行含假名」判定。
5. 同一事件内的脚本配对：见 R4。
6. 仍无法判定时：不同未知样式不得合并；优先把含假名的样式作 `text`，否则第一条作 `text`、其余作 `translation`，并标记 ambiguous。

语言范围：

- 保证「日文原文 + 简体/繁体中文译文」。
- 其他语言作为 best-effort 译文候选：只有与日文正文在同一/邻近时间戳成对时，才可标为 `translation`；不进入索引与分词。
- 中文译文优先于英文/其他译文用于展示；多译文轨不得把英文轨当正文。
- 没有日文**对白**时（日文 OP/ED 歌词不算对白）：中文样式作 `text`；若同一时间戳存在日文歌词，归一化时再把中文降为 `translation`。中英无日文对白时，中文作正文、英文作译文；不同语言不得合并成一条。

### R4. 同一事件双语拆行

- 将 `Text` 按 `\N` / `\n` 拆成多个段落；保留每段自己的覆写标签。
- 当同一事件同时出现「含假名的日文段落」与「纯汉字中文段落」时，输出两条 `SubtitleLine`：一条 `text`、一条 `translation`，`time` / `endTime` 相同。
- 同一角色有多段时，段落用 `\n` 连接；不得把日文与中文重新拼回同一条 `rawText`。
- 证据不足（只有纯汉字、无法区分日文与中文，或没有可靠的字体/脚本边界）时保持一条 `text`，不猜测。
- 同一样式混合双语只在样式级判定为 mixed 时启用事件级脚本配对，标记 `roleSource='script-pair'`；不得对 karaoke / sign / note 样式启用。

### R5. 时间轴配对

- 先按完全相同的 `Start` 配对。
- 没有完全相同时间戳时，允许在唯一候选、时间区间重叠、偏差很小的条件下把译文吸附到正文时间；容差只保留一个常量。
- 多候选、跨多句、无法唯一确定时不做强行配对；宁可不显示译文，也不显示错译文。
- `lines` 保留原文件时间用于诊断；`timedCandidates` 可使用吸附后的展示时间。

### R6. 同时间戳合并

- 只合并同一角色、同一语言类的正文行（例如同时说话的两条日文正文）。
- `text` 与 `translation` 永不合并。
- 不同未知样式不得因为时间戳相同而被合并成一条混合文本。
- 合并后的正文多行用 `\n` 连接，`endTime` 取最大值；译文单独保留。

### R7. 解析契约

- `SubtitleLine` 增加可选的诊断字段：`language`（语言类提示）、`roleSource`（角色来源）、`ambiguous`（是否降级猜测）。
- `SubtitleParseResult.counts` 增加 `ambiguous` 计数。
- `parseSubtitle` 接受可选来源上下文（至少包含字幕文件路径/后缀），供语言后缀与诊断使用；仍保持纯函数，不直接读文件。
- 不保留旧解析产物的兼容形状；调用方全部同步更新。

### R8. 索引与展示

- indexer 只入库 `role='text'` 的行；`translation` 仍不入库、不进分词。
- 视频字幕的 `endTime` 继续随正文行入库。
- `fileResolver.readLyricsMetadataFile` 与 indexer 共用解码与解析入口；展示层仍通过 `buildLyricsEntries` 配对原文/译文。
- 视频字幕列表必须把原文与译文渲染成独立行；原文内部的多行 `\n` 要保留，不得被 HTML 空白规则折叠。

### R9. 诊断

- 解析结果暴露 `roleSource` / `ambiguous` / `ambiguous` 计数，供测试与后续排查。
- 本期不增加用户可见的解析诊断面板或手动覆盖 UI。
- 解析失败、无法配对、未知样式不为“静默成功”；至少在解析结果中可计数。

### R10. 卡拉 OK 边界

- 本期不重建「一个音节一条事件」的卡拉 OK 行，不引入 `\k` / `\kf` / `\ko` 解析。
- 现有卡拉 OK 行为作为已知限制记录；另立任务处理。

## Acceptance Criteria

1. **U149 现场**：用真实 U149 01 集解析后，13:00 的 `text` 只含日文 `さては私に一目ぼれしたロリコンね`，`translation` 只含中文 `想必是对我一见钟情的萝莉控吧`；搜索索引不出现两者拼接的单行。
2. **SweetSub 不回归**：Oniichan 01 集的 `text` / `translation` 计数仍为 280 / 280；`Text - CN` / `OPCN` / `EDCN` 仍判译文，`Text - JP` / `OPJP` / `EDJP` 仍判正文。
3. **同一事件双语**：樱花庄 01 集 `*Default` 的 `日文\N{\fn...}中文` 被拆成独立 `text` / `translation`；日文多段内部用 `\n` 保留，中文不进入正文。
4. **编码**：UTF-16LE/BE BOM 的 ASS 能解析出正确文本；严格 UTF-8 失败的 GB18030 文件走兜底并能识别 `[Events]`；UTF-8 文件行为不变。
5. **Actor**：`Format` 使用 `Actor` 的文件中，`Actor=Credit`（或 `Name=Credit`）的事件被排除。
6. **样式表**：`[V4 Styles]` 与 `[V4+ Styles]` 均能解析；`Format:` 顺序打乱后结果不变。
7. **未知样式**：不同未知样式在同一时间戳时不会合并成一条混合文本；解析结果有 ambiguous 计数。
8. **同一样式混合**：同一样式同一时间戳出现假名/纯汉字对时，按 script-pair 拆成正文/译文；不满足证据条件时保持一条正文。
9. **时间轴容差**：合成夹具中，译文偏移在容差内且唯一时能配对；多候选或超出容差时不配对。
10. **多译文轨 / 无日文对白**：Love Live Movie 的 `the cn` 作为中文主语言正文，`the en` 作为英文译文候选，不作为正文；展示优先中文，不跨语言合并。
11. **合并边界**：同时说话的两条日文正文仍合并；日文正文与中文译文永不合并。
12. **索引与展示**：视频条目重建后，搜索命中的正文不含中文译文；视频字幕列表原文/译文独立显示，内部换行保留。
13. **门禁与回归**：`pnpm --filter @okashi/lyric-parser test`、`pnpm --filter @okashi/indexer test`、`pnpm typecheck`、`pnpm test`、`pnpm check:subtitle-pairing`、`pnpm check:architecture` 全绿；桌面端 build 成功并完成一次真实字幕搜索/播放/字幕联动。
14. **真实样本审计**：对本地 969 个 ASS 运行审计脚本，输出 ambiguous 计数与抽样混合行；已知 U149 / SweetSub / 樱花庄 / Ghost / Love Live 样例必须符合上述预期。卡拉 OK 片段不计入本任务的失败。

## Out of Scope

- libass / JASSUB / 任何 ASS 画面渲染与像素级还原。
- ASS 字体、特效、排版、typesetting 的正确显示。
- 卡拉 OK 音节分行（`\k` / `\kf` / `\ko` / Effect）。
- SRT 双语配对与 SRT 编码重构（本期只做 ASS；SRT 现有行为保持）。
- 用户手动指定样式角色 / 手动覆盖译文。
- 旧索引库、旧解析产物、旧 `SubtitleLine` 形状的兼容迁移。
- 字幕解析器版本自动重解析机制；本任务直接改契约，验证时重建一次。

## Key Decisions

- **D1**：继续自研 `@okashi/lyric-parser` 结构解析，不引入 libass/JASSUB/ass-compiler。
- **D2**：目标是文本语义与搜索/展示分离，不是画面渲染。
- **D3**：保证日文 + 简体/繁体中文；其他语言只做 best-effort 译文候选，不入索引。
- **D4**：编码支持 UTF-8 / UTF-16 BOM + GB18030 兜底。
- **D5**：同一事件双语在解析层拆行，强证据才拆。
- **D6**：未知样式分层推断；不同未知样式绝不合并；ambiguous 可诊断。
- **D7**：时间轴先精确、后唯一小容差；不强行多对多。
- **D8**：项目未发布，直接重构契约与索引，不做兼容；本地验证重建一次。
- **D9**：诊断只进解析结果与测试，不做用户 UI。
- **D10**：同一样式混合只在样式级 mixed 时启用 script-pair。
- **D11**：卡拉 OK 分行不在本期范围。

## Risks / Deferred

- 样式级脚本聚合仍可能把纯汉字日文误判为中文；因此显式样式词元与同族关系优先，ambiguous 必须可计数。
- 同一样式混合的事件级配对是启发式；只在条件满足时启用。
- 一个译文覆盖多句原文、或一个译文轨对应多个正文轨时，本期宁可留空，不做强行对齐。
- 卡拉 OK 事件仍会产生音节级文本；这是已知限制，另立任务。
- 真实样本审计依赖作者本机 `F:\Videos`；自动化测试必须使用合成夹具，不能把真实路径作为必跑测试。

## Open Questions

无。上述范围、兼容性、风险与验收已确认。
