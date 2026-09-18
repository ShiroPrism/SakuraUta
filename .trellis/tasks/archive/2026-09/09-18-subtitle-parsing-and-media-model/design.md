# C1 技术设计：字幕解析与媒体模型泛化

> 本文只写**本任务自己的**设计取舍。跨子任务已冻结的部分（媒体身份、schema 形状、解析产物结构、搜索/端点契约）见父任务 `design.md` §2.1–§2.4 / §3 / §4.1–§4.4，此处不复述、不修改。
> 若本文件与父 `design.md` 冲突，以父文件为准（先改父文件再改代码）。

## 1. 解析器落位：扩容 `packages/lyric-parser`，不新建包

**决定**：把字幕解析放进 `packages/lyric-parser`（新增 `src/subtitle/` 目录，从 `src/index.ts` 再导出），**不**新建 `packages/subtitle-parser`。

**理由**：

1. 该包的职责描述本就是「带时间戳的文本行 → 结构化行」，字幕与 LRC 是同一件事的两种方言；新建包要再来一份 `package.json` / `tsconfig` / build 脚本 / workspace 声明 / dist 解析链，收益为零。
2. ADR-0017 / ADR-0023 已预告「未来统一 transcript / lyrics / subtitle」，同包内演进与那个方向一致。
3. 保持包名 `lyric-parser` 不变（**不重命名**）：包间运行时解析走 `dist`，重命名会打断 `apps/desktop` 的依赖声明、`pnpm-lock` 与历史恢复链。名字暂时不精确这件事记进 ADR-0029 的 Consequences。

**落位**：

```
packages/lyric-parser/src/
  index.ts            ← 既有 LRC + 再导出字幕模块（保持既有导出名不变）
  lrc.ts              ← 从 index.ts 抽出的既有 LRC 实现（纯搬迁，行为零变化）
  subtitle/
    index.ts          ← parseSubtitle / detectSubtitleFormat
    ass.ts            ← ASS 解析（Format: 行驱动）
    srt.ts            ← SRT 解析（BOM / 多行 cue）
    text.ts           ← 覆写标签剥离、换行归一、空白压缩
    style-role.ts     ← 样式族 → role 判定表
```

⚠️ 搬迁 `lrc.ts` 属于「纯移动」改动：`pnpm test` 里既有 LRC 单测必须继续通过，且 `parseLrcWithStats` 的导出名与签名一字不改。

## 2. ASS 解析：`Format:` 行驱动

```
[Events] 段落内维护一个字段索引表
  Format: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text
  → ['Layer','Start','End','Style','Name','MarginL','MarginR','MarginV','Effect','Text']

每个事件行：<Type>: <fields...>
  Type 只取 'Dialogue'（'Comment' → excluded）
  按索引表切分：Text 是最后一个字段 → join 剩余部分（文本里可能含逗号）
  Start/End → 秒（H:MM:SS.cc，厘秒）
  Style → 查样式族表得 role
  Name  → 'Credit'（不区分大小写）→ excluded
```

边界情况与处置：

| 情况 | 处置 |
| --- | --- |
| `Format:` 行后字段数少于 10 | 记为 `invalid`，跳过该行的解析（不抛异常） |
| 同一文件出现第二个 `Format:`（罕见） | 以后出现的为准（真实文件只有一条，写测试锁住行为） |
| `Dialogue:` 行字段数少于索引表要求 | `invalid` 计数 + 跳过 |
| `Text` 为空或只有覆写标签 | `excluded(empty)` |
| 时间解析失败（`0:00:00.xx` 之外的形状） | `invalid` + 跳过 |
| 无 `[Events]` 段 | 返回空结果，`counts.invalid` 记 1 |

## 3. 样式族 → role 判定表

判定顺序（先黑名单，再语言族，最后兜底为 `text`）：

| 条件 | role | 命中真实文件的样式 |
| --- | --- | --- |
| `Name` = `Credit`（忽略大小写） | `excluded(style)` | 片尾署名卡（`Sign` 样式） |
| 样式名精确等于 `Sign` | `excluded(style)` | 片头卡 / 标题 |
| 样式名精确等于 `Ruby` | `excluded(style)` | 注音 |
| 样式名匹配 `/\bCN\b/i` 或含 `CN` 作为词（`Text - CN`、`Text - CN - top`、`OPCN`、`EDCN`） | `translation` | 中文字幕轨 |
| 其余 | `text` | `Default`、`Text - JP`、`Text - JP - top`、`OPJP`、`EDJP` |

**为什么用样式名而不是「含假名」判断**：真实文件里 `OPJP` 有 `蟻!? 梨!?` 这种**纯汉字 + 符号**的日文行；而 `OPCN` 的 `柚吧!? 莓吧!?` 会含汉字。用「含假名」判定会把日文行错判成中文（父 `design.md` §2.0 的 C3 条）。样式族是发布组显式给出的语义，确定性更高。

**兜底原则**：判不出来时归 `text`（宁可多入库、不要漏台词）；而中文族误判成日文的风险由「样式名必须含 CN」这一显式条件挡住，不靠启发式。

## 4. 文本清洗

```
① 剥覆写块：/\{[^}]*\}/g → ''
   （真实文件里的形态：{\3c&HDDAB2F&}{\an1}{\fs36\pos(960,1063)\clip(m 460 947 …)\fn华康方圆体W7\c&H9D65EF&\3c&HF9F8F9&}{\fscx90}）
② 换行归一：\\N（ASS 硬换行）+ \\n（软换行）+ 真实 \r\n / \n → '\n'
③ 空白归一：\u00A0（NBSP）与 U+3000（全角空格）→ ' '，再把连续空格压成一个
④ 逐行 trim，去掉首尾空行；若结果为空串 → excluded(empty)
⑤ 不用去除 ♪ ♡ ー 々 之类符号：ADR-0017 的歌词文字判定在**分词层**已处理标点不入榜，
   解析层删字符会让「原文」与屏幕上的字幕不一致（展示层要照原样显示）
```

⚠️ 第 ⑤ 条是刻意的：解析层**不做** ADR-0017 的过滤，那件事由 `isLyricToken` 在分词口径上做。两层职责不要合并。

## 5. 扫描器改造（`packages/indexer/src/scanner.ts`）

1. `RootUsage` 增加 `asVideo`；`resolveRootUsages()` 只接收 `audioDirs` / `lyricsDirs` 时行为不变（**回归点**），新增 `videoDirs` 参数时同根去重仍生效。
2. 视频扩展名常量 `VIDEO_EXTENSIONS = {'.mkv', '.mp4'}`、字幕 `SUBTITLE_EXTENSIONS = {'.ass', '.srt'}`。
3. 新增 `videoByBaseKey`（与 `audioByBaseKey` 同形、同样 first-wins + warn），来源是 `asVideo` 根的遍历结果。
4. 新增第三个配对循环：遍历 `asVideo` 根里的字幕文件 → `baseKey` 剥语言后缀 → 查 `videoByBaseKey` → 无对应视频则 `continue`（孤儿丢弃）→ `pickPrimarySubtitle` 选首选 → 产出候选，并把落选者收进 `subtitleSources`。
5. `seenSongIds` 去重对视频条目同样生效；视频 `songId` 带 `video:` 前缀，天然与音频不撞。
6. `StatJob.kind` 由 `'lrc' | 'audio'` 扩为 `'lrc' | 'subtitle' | 'audio' | 'video'`；`ScannedSong` 的字段名**保持** `lrcMtimeMs` / `audioMtimeMs`（= 文本文件 / 媒体文件），按 kind 归位。注释写清语义。
7. 删除豁免（`packages/indexer/src/index.ts` 的 `isExemptFromRemoval`）同时看 `lrcPath` 与 `audioPath` —— 对视频条目分别即字幕与视频，逻辑无需改（**回归点**：确认它本来就是这样写的）。
8. `normalizeScanArgs` 的三处调用方（CLI / desktop `libraryIndexer` / 测试）都要补 `videoDirs` 传参。

## 6. 设置项 `videoDirs` 全管线清单

| 位置 | 改什么 |
| --- | --- |
| `data/settings.json` 形状 | 增加 `videoDirs: string[]`（缺失时按 `[]` 处理，开关关闭态） |
| `main/services/workspaceConfig.ts`（或等价模块） | `getWorkspacePaths()` 返回三元组；`saveSettingsJson()` 写三个数组；读旧文件时容错缺字段 |
| `main/handlers/settingsHandlers.ts` | GET 返回 `videoDirs`；POST 接收并**校验目录存在**（视频目录不校验扩展名，与 lyrics 目录的 `.lrc` 校验不同 —— 这里只校验可访问性） |
| `main/server/apiServer.ts` | 接线处补三个数组 |
| `main/services/libraryIndexer.ts` | `runIncrementalIndexWithPaths` / `triggerEnrichTokens` / `triggerBackfillDurations` / `rebuild` 都传 `OKASHI_VIDEO_DIR`（`path.delimiter` 连接，与既有两个变量同形）；`WATCHED_FILE_EXTENSIONS` 加 `.mkv` `.mp4` `.ass` `.srt` |
| `packages/cli/src/cli.ts` | 解析 `OKASHI_VIDEO_DIR`；usage 文本补一行 |
| `renderer/views/SettingsView.vue` + `useSettings.ts` | 增加「视频目录」输入面（复用既有目录选择器与列表样式），props 增加 `videoDirs` |

⚠️ 逐项确认「目录为空数组时的行为」与改动前一致：不配视频目录时，扫描路径、耗时、结果都不变（父 `design.md` §6 的兼容性要求）。

## 7. `/api/lyrics-metadata` 的字幕分支

`main/services/fileResolver.ts` 的 `readLyricsMetadataFile()`（当前在 `:385`）：

```
读 song_state 行 → 拿 lrc_path + media_kind
if media_kind === 'audio'  → 既有 LRC 分支（TIMESTAMP_REGEX 那套）不变
if media_kind === 'video'  → 新分支：
    content = readFile(subtitlePath)
    { timedCandidates } = parseSubtitle(content, detectSubtitleFormat(path))
    把 timedCandidates 直接喂进**既有的**分组 + 挑主行 + 译文配对代码（那段代码提取成局部函数，
    两个分支共用；不得复制一份）
    tags = []（字幕文件没有 [ti:]/[ar:] 这类标签）
    entries 形状与原来完全一致（time / timestampLabel / rawText / translationText）
```

⚠️ 现有分组逻辑里的「含假名者当主行」启发式**保留不改**：它服务的是一组内的挑行（ASS 的 JP/CN 成对同时间戳时，JP 行含假名 → 被挑为主行），与入库口径（样式族）是两条独立的判定，前者是展示、后者是索引。这两件事刻意不同源，注释里写明。

## 8. 风险

| 风险 | 处置 |
| --- | --- |
| 真数据 12 集里出现本任务没覆盖的样式名或事件形态 | 解析器把「未知样式」记进 `counts`，重建后抽查 12 集的结果；发现新形态补进样式族表与测试 |
| `resource/` 的 SRT 与 VCB 的 mkv 基名不同 → 配不上，可能被误判为「配对失效」 | 验收里明确它只作解析夹具（父 prd K7） |
| `.mp4` 视频与同名 `.ass` 并存但用户其实想用另一个 | 首选优先级写死在 `pickPrimarySubtitle` 并由单测锁住；落选者能在 `subtitle_source` 里查到 |
| 搬迁 `packages/lyric-parser/src/index.ts` 到 `lrc.ts` 时改了行为 | 既有 LRC 单测必须全绿；`git diff` 里该文件只应有 import/export 变化 |
