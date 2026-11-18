# Design

## 1. 目标与原则

本设计只解决「ASS 字幕文本语义」：

- 从字幕文件可靠读出事件与样式；
- 判定每条事件是正文、译文还是排除；
- 同一事件内的双语拆成两条角色行；
- 同时间戳内只合并同角色、同语言类的正文；
- 译文只供展示，不入库、不进分词。

不解决 ASS 画面渲染、字体/特效排版、卡拉 OK 音节分行。设计原则：

1. `@okashi/lyric-parser` 仍是唯一结构解析与角色推断实现，不引入 libass/JASSUB/ass-compiler。
2. 编码在文件读取边界完成；解析函数保持纯函数。
3. 显式样式语义优先；脚本统计只做兜底；无法判定时宁可 ambiguous，也不混合。
4. 不保留旧 `SubtitleLine` / `SubtitleParseResult` 形状；调用方同步改。

## 2. 数据流

```
字幕文件 bytes
  → decodeSubtitleBuffer()             // 编码
  → parseSubtitle(content, format, opts)
      → parseAss()
          → parseAssStyles()           // [V4+ Styles] / [V4 Styles]
          → parseAssEvents()           // Format-driven
          → buildStyleProfiles()       // 显式词元 + 同族 + 脚本统计
          → splitSameEventBilingual()  // \N / \n 段落拆行
          → classifyEventRoles()       // text / translation / excluded
          → pairTranslationLines()     // 精确 + 唯一小容差
          → mergeSameTimestampTextLines()
      → timedCandidates
  → indexer: 只取 role='text'
  → fileResolver: buildLyricsEntries(timedCandidates)
```

## 3. 契约

### 3.1 `SubtitleLine`

```ts
export type SubtitleLineRole = 'text' | 'translation' | 'excluded';
export type SubtitleLanguageHint = 'ja' | 'zh' | 'en' | 'other' | 'unknown';
export type SubtitleRoleSource =
  | 'style'
  | 'style-pair'
  | 'script'
  | 'script-pair'
  | 'fallback'
  | 'excluded';

export interface SubtitleLine {
  time: number;
  endTime: number | null;
  rawText: string;
  role: SubtitleLineRole;
  styleName?: string;
  excludedReason?: 'comment' | 'style' | 'empty' | 'drawing';
  language?: SubtitleLanguageHint;
  roleSource?: SubtitleRoleSource;
  ambiguous?: boolean;
}
```

`language` 是角色推断与合并用的语言类提示，不是最终入库语种；最终 NLP 路由仍由 `@okashi/nlp` 的 `detectLanguage` 决定。`roleSource` 只作诊断。`ambiguous` 表示该行经过了启发式降级或无法唯一配对。

### 3.2 `SubtitleParseResult`

```ts
export interface SubtitleParseResult {
  format: SubtitleFormat;
  lines: SubtitleLine[];
  counts: {
    text: number;
    translation: number;
    excluded: number;
    invalid: number;
    ambiguous: number;
  };
  timedCandidates: Array<{
    time: number;
    rawText: string;
    order: number;
    role: SubtitleLineRole;
  }>;
}
```

`timedCandidates` 只含 `text` / `translation`；`time` 可为吸附后的展示时间，`lines` 保留原文件时间。`order` 仍是展示顺序（同时间戳 `text` 在前）。

### 3.3 解析入口

```ts
export interface SubtitleParseOptions {
  /** 仅用于诊断与可选的语言后缀提示；不直接读文件。 */
  sourcePath?: string;
}

export function parseSubtitle(
  content: string,
  format: SubtitleFormat,
  options?: SubtitleParseOptions
): SubtitleParseResult;
```

`parseSubtitle` 不解析文件后缀作为核心判据；文件后缀只作为诊断/弱提示。样式名、样式表、同时间戳关系与脚本统计才是主证据。

### 3.4 解码入口

新增 `packages/lyric-parser/src/subtitle/decode.ts`：

```ts
export interface DecodedSubtitle {
  text: string;
  encoding: 'utf-8' | 'utf-16le' | 'utf-16be' | 'gb18030';
  usedFallback: boolean;
}

export function decodeSubtitleBuffer(buffer: Uint8Array): DecodedSubtitle;
```

规则：

1. `EF BB BF` → UTF-8 BOM。
2. `FF FE` → UTF-16LE；`FE FF` → UTF-16BE。
3. 其他先 `new TextDecoder('utf-8', { fatal: true })`。
4. UTF-8 失败 → `new TextDecoder('gb18030')`；仅当结果含 `[Script Info]` / `[Events]` / `[V4+ Styles]` / `[V4 Styles]` 时接受。
5. 仍失败 → UTF-8 replacement 解码，`usedFallback=true`，让解析器按 invalid/空结果处理，不抛文件级异常。

Node 20 与 Electron 42 的 `TextDecoder` 均支持上述编码；不新增依赖。

## 4. 模块划分

| 文件 | 职责 |
| --- | --- |
| `subtitle/decode.ts` | 字节 → 文本；BOM/GB18030 兜底 |
| `subtitle/ass.ts` | 段落、样式表、事件解析；`Actor` / `Name` 兼容 |
| `subtitle/style-role.ts` | 样式词元、同族关系、样式 profile 与角色推断 |
| `subtitle/text.ts` | 现有清洗；新增段落切分辅助 |
| `subtitle/segments.ts` | 同一事件内按 `\N` / `\n` 拆段、字体覆写边界 |
| `subtitle/index.ts` | 编排放：拆分、配对、合并、`timedCandidates` |

不新增 package，不引入外部解析器。

## 5. 算法

### 5.1 样式表

`parseAssStyles()`：

- 识别 `[V4+ Styles]` 与 `[V4 Styles]`。
- `Format:` 行驱动字段索引；`Style:` 行按索引切分。
- 保存 `{ name, fontName, alignment, marginV }`，用于诊断与弱证据；不参与渲染。
- 样式名大小写不敏感匹配，但保留原始名用于诊断。

### 5.2 事件解析

`parseAssEvents()`：

- 继续用 `Format:` 字段索引；`Text` 若是末位则吸收剩余逗号；若在中间，按「总字段数 − Text 后应有字段数」定位。
- `actorName` 取 `Format` 中的 `name` 或 `actor`，两者都转小写后参与 `Credit` 判定。
- `Comment` 照旧排除；`Dialogue` 进入角色推断。
- 畸形 `Format`（缺 `start` / `end` / `text`）记 invalid，不猜测。

### 5.3 样式 profile

对每个样式聚合：

```ts
interface StyleProfile {
  name: string;
  familyKey: string;
  explicitLanguage: SubtitleLanguageHint | null;
  eventCount: number;
  kanaEventCount: number;
  hanOnlyEventCount: number;
  latinEventCount: number;
  mixedScript: boolean;
}
```

显式语言词元：

- 中文：`cn` / `ch` / `chs` / `cht` / `sc` / `tc` / `zh` / `zw` / `tw` / `hk` / `gb` / `big5`，以及 `简` / `繁` / `中` / `汉` / `漢`。
- 日文：`jp` / `jpn` / `jap` / `ja`，以及 `日` / `日本語`。
- 英文：`en` / `eng` / `english`（只作 best-effort 译文候选）。

匹配规则：

- 先按分隔符分词；`ch` 必须是独立词元或已知前缀后缀（`Dial-CH`、`OPCN`），不能让 `Chocola` 命中。
- 支持已知拼接：`OPCN` / `EDJP` / `Dial-CH` / `Cmt-CH` / `DefauJP` / `HappyJP` / `Ras - CN`。
- 显式排除样式优先于语言词元。
- `Cmt` / `Comment` 是注释样式，必须进入排除表，不能因为带 `-CH` 而被判译文。

同族关系（只统计 `eventCount > 0` 的样式，避免 0 事件的 `Default_JP` 把 `Default` 误判成译文）：

- `familyKey` 去掉语言词元与尾随数字/分隔符：`Dial-JP2` → `dial`，`OPCN` → `op`，`DefauJP` → `defau`。
- 若同族中一个样式显式日文、另一个无标记，则无标记样式在存在日文正文时作译文候选（如 `DefauJP` / `Defau`）。
- 若同族两边都显式（`OPJP` / `OPCN`），直接按显式语言。

样式级脚本统计：

- `kanaEventCount / eventCount >= 0.15` 且至少 3 个事件 → 日文证据。
- `kanaEventCount === 0` 且 `hanOnlyEventCount > 0` 且至少 3 个事件 → 中文候选证据。
- 两者都成立 → `mixedScript=true`。
- 纯汉字日文（`蟻!? 梨!?`）不能被单行假名规则判成中文；显式样式词元/同族优先，统计只作兜底。

### 5.4 文件级角色

先建立 `styleRole`：

1. 排除样式/`Credit` → `excluded`。
2. 显式中文 → `translation`。
3. 显式日文 → `text`。
4. 同族关系补足。
5. 样式统计：
   - 文件存在日文样式且该样式为中文候选 → `translation`；
   - 文件没有日文样式且该样式为中文候选 → `text`（中文单语文件仍可搜索）；
   - 英文候选且文件存在日文样式 → `translation`（best-effort，展示优先级低于中文）；
   - 其他 unknown。

对白 / 歌词区分与多语言兜底：

- `isLyricsStyleName` 按样式词元与同族基名识别 OP/ED/插入歌/歌名等歌词样式（`OPJP`、`Vinland-op-jp`、`Songtitle`、`music`、`JP - up` 等）。
- `hasJapaneseDialogueStyle` 只统计**有事件**且不是歌词样式的日文样式；日文 OP/ED 歌词不算「有日文对白」。
- 没有日文对白时：中文样式作 `text`，英文样式在有中文正文时作 `translation`；不同语言不合并。
- 若同一时间戳同时存在日文歌词与中文样式（例如 `JP` / `CN` 的 OP/ED），归一化把中文降为 `translation`；中文单语文件仍保留中文正文。
- 该口径解决中文单语、只有日文 OP/ED 的中文字幕、以及中英无日文对白（Love Live Movie）三类文件。

### 5.5 同一事件拆段

`splitAssTextSegments(rawText)`：

- 按字面 `\N` / `\n` 切段，保留每段前导覆写块。
- 每段用现有 `cleanSubtitleText` 清洗。
- 记录该段是否以字体覆写 `\fn...` 开头（`hasFontOverride`）。

拆分条件（全部满足）：

1. 至少两段；
2. 至少一段含假名，至少一段为纯汉字（无假名）；
3. 至少一个强边界：纯汉字段带 `\fn` 覆写，或该样式 profile `mixedScript=true`，或同族存在显式中文样式；
4. 样式不是 `Sign` / `Note` / `Ruby` / 卡拉 OK 样式。

输出：

- 日文段按原顺序用 `\n` 连接成一条 `text`；
- 中文段按原顺序用 `\n` 连接成一条 `translation`；
- 两条 `time` / `endTime` 相同；
- `roleSource='script-pair'`，`ambiguous=true`（因为使用了脚本启发式）。

不满足条件：保留一条 `text`，不猜。

### 5.6 同一样式混合的 event-level 兜底

在 `pairTranslationLines` 之前，对同一时间戳、同一样式的多条行：

- 若样式 profile `mixedScript=true`；
- 且一条含假名、另一条纯汉字无假名；
- 且样式不是排除样式；

则把纯汉字行标为 `translation`，`roleSource='script-pair'`，`ambiguous=true`。这覆盖 Ghost in the Shell 的 `Default` 例子。只对重复出现的模式启用；单次偶发不启用。

### 5.7 时间轴配对

常量：

```ts
const SUBTITLE_TRANSLATION_MATCH_TOLERANCE_SEC = 0.08;
```

对每条 `text`：

1. 找同 `time` 的 `translation`；若恰好一条，配对。
2. 否则在容差内找 `translation`，要求：
   - 时间区间有重叠；
   - 最近候选唯一（不能两个候选同等接近）；
   - 不跨越多个正文行。
3. 配对成功时，`timedCandidates` 中的译文使用正文时间；`lines` 保留原时间。
4. 找不到或多个候选：不配对，译文不进入 `timedCandidates`（或保留为孤立译文，但不吸附）。

多对多不强行配对；宁可留空。

### 5.8 合并

`mergeSameTimestampTextLines()` 改为：

- 只合并 `role='text'`；
- 且 `language` 相同（`ja` / `zh` / `en` / `other` / `unknown`）；
- 若 `language='unknown'`，只有 `styleName` 相同才合并；
- `translation` 永不合并；
- 合并后 `rawText` 用 `\n` 连接，`endTime` 取最大。

在合并前做一次时间戳组规范化：

- 组内若有多条 unknown `text` 且没有 `translation`，第一条保留 `text`，其余改 `translation`（`roleSource='fallback'`, `ambiguous=true`）。
- 组内若已有明确 `text` + 明确 `translation`，unknown 行按语言证据归入其一；归不了则 `translation` + ambiguous。

这样保证「一个时间戳最多一条正文」的既有下游模型不被破坏，同时不产生混合文本。

## 6. 索引与展示

### 6.1 indexer

`packages/indexer/src/index.ts` 的 `parseSongForIndex`：

```ts
const buffer = await fsPromises.readFile(song.textPath);
const { text } = decodeSubtitleBuffer(buffer);
const parsed = parseSubtitle(text, format, { sourcePath: song.textPath });
```

只取 `role='text'`；`translation` 不入库。`endTime` 照旧写入。

### 6.2 fileResolver

`apps/desktop/src/main/services/fileResolver.ts`：

- 先判 `resolveSongMediaKind`。
- 视频分支用 `readFile(textPath)` + `decodeSubtitleBuffer`；音频分支保持 `readFile(..., 'utf8')`。
- 仍调用 `buildLyricsEntries(timedCandidates)`；不新增第二套分组逻辑。

### 6.3 renderer

`apps/desktop/src/renderer/components/VideoPlaybackPanel.vue`：

- 原文/译文仍是两个 span。
- 给两个 span 加 `whitespace-pre-line`（或等价 `white-space: pre-line`），让同角色内部 `\n` 保留；不得把 `\n` 折叠成空格。
- 搜索命中卡片仍显示正文 `rawText`；若正文有多行，允许其自然换行，不新增额外容器。

### 6.4 多译文排序

- `timedCandidates` 同时间戳排序：`text` 在前；`translation` 内按语言优先级 `zh` > `en` > `other`，再按 `order`。
- `buildLyricsEntries` 仍取组内第 2 条作为展示译文；不新增第二套配对逻辑。
- 中文单语/英文单语/无日文对白的文件，主语言行仍是 `text`，不会被当成译文吞掉。

## 7. 诊断与错误

- `SubtitleLine.roleSource` 取值：`style` / `style-pair` / `script` / `script-pair` / `fallback` / `excluded`。
- `SubtitleLine.ambiguous=true` 计入 `counts.ambiguous`。
- 解析失败、畸形 Format、空文本仍走 `invalid` / `excluded`。
- 不做用户可见 UI；测试与真实样本审计读取这些字段。

## 8. 兼容与迁移

- 项目未发布，不做旧契约兼容。
- `SubtitleLine` / `SubtitleParseResult` 形状可变；所有调用方同步改。
- 不新增解析器版本表或自动迁移。
- 解析器改动后必须重建一次索引；本地验证可使用临时夹具，真实库由用户执行一次 `rebuild`。
- `line_token_cache` 不需要改键；正文文本变化会由行文本 key 自然区分。

## 9. 备选方案与否决

| 方案 | 否决理由 |
| --- | --- |
| libass/JASSUB 渲染 | 只解决画面还原，不提供原文/译文语义；5MB + LGPL + Worker/canvas；会让索引与展示出现两套解析。 |
| `ass-compiler` 替换结构解析 | 仍不判角色；替换一份已测解析器不解决本次问题。 |
| 只扩 `CN` 到 `CH` | 不覆盖同事件双语、Actor、编码、同一样式混合与多译文轨。 |
| 全文件「含假名」判日文 | ADR-0029 已否决；纯汉字日文会误判。 |
| 所有非日文都当译文 | 中文单语/英文单语会被错误吞掉；只对与日文成对的候选生效。 |
| 多对多强制配对 | 会把一句译文贴到错误正文；宁可留空。 |
| 卡拉 OK 音节合并 | 需要 `\k` / `\kf` / `\ko` 与 Effect 语义，另立任务。 |

## 10. 风险与回滚

风险：

1. 样式级脚本统计误判纯汉字日文；用显式样式/同族优先、ambiguous 可计数缓解。
2. 同一样式混合的脚本配对是启发式；只对 mixed 样式且重复模式启用。
3. 译文轨道偏移、一对多翻译仍可能留空；这是刻意的保守策略。
4. 卡拉 OK 仍按音节入库；另立任务。

回滚：

- 代码回滚后重建索引即可恢复旧正文行；不涉及不可逆 schema 变更。
- 若新解析导致真实库大量 ambiguous，可先保留 `roleSource` 诊断，再调整阈值/词元表，不需要改数据模型。
