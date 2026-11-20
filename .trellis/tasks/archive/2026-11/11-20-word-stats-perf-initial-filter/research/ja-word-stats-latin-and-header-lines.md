# Research: 日语词频混入拉丁词条（ADAMAS / ACG / AHEAD）根因

- Query: 词频统计选择「日语」时，为什么曲库结果混入 ADAMAS、ACG、AHEAD 等拉丁词条，词性却是日语名词、读音/罗马音与词形相同？是日语句中的英文单词被日语分析器当名词入库，还是整行/整曲被误标 `ja`，还是统计查询缺过滤？
- Scope: internal（代码 + 真实索引库只读审计）
- Date: 2026-11-20
- Task: `.trellis/tasks/11-20-word-stats-perf-initial-filter`
- 性质：只读调研；未修改任何产品代码、schema 或索引库。

## 结论（TL;DR）

1. **不是整曲被误标 `ja`。** 纯拉丁行仍路由 `en`，真实库中有 83,510 条 `lyric_tokens.lang='en'`（其中 83,341 条含拉丁字母）。「日语歌曲里的所有歌词都按日语入库」不成立。
2. **主因是「行路由语种」被当作「token 语种」写入。** 一行只要含假名（或歌曲被判定为日语主导），整行就交给日语分析器；日语分析器输出的每个 token 都硬编码 `lang='ja'`，包括行内的拉丁单词。因此日语句中的 `I` / `yeah` / `My` / `LOVE` 等会以 `lang='ja'`、日语名词词性入库。
3. **ADAMAS / ACG / AHEAD 这三个具体例子还有第二层原因：它们来自 LRC 的「标题 - 艺人」首行，而不是歌词句。** 这些行本身含日文（《刀剑神域》、すすめ、水木一郎 等），所以行级路由判 `ja` 并没有错；错误是**它们根本不该作为歌词入库**。这是 ADR-0017 / 0.17.3 明确记录的「已知未覆盖」缺口。
4. **统计查询没有漏 `lang` 过滤。** `wordStats` 的 library / playlist / media 三条读路径和前端缓存签名都带 `lang`。问题在于 `lyric_tokens.lang` 的语义是「引擎路由语种」，不是用户看到的「词条语言」。日文行里的英文词因此被正确地（按当前契约）筛选进了日语榜。
5. **最小根因修复应分两处：**
   - 在 `@okashi/core` 增加「词频统计语言成员」判定，并在 `@okashi/indexer` 重建 `word_stats_*` 时应用，让日语榜只收含日文文字的 base_form；**不要改 `isLyricToken`**。
   - 在 `@okashi/lyric-parser` 排除 LRC 首部「标题 - 艺人」行；否则标题行仍会污染日语榜（包括标题里的汉字词）。
6. **历史数据必须全量 `rebuild`**（不是增量 `index`）：标题行要从 `song_lyrics` 消失，路由修正要重写 `lyric_tokens`，统计派生表要按新口径重建。
7. **如果目标是让日文歌里的英文词正确出现在英语榜 / 词卡（UPOS、lemma、无读音），那是更大的根因工程**：需要混合脚本行按 script 分段、拉丁段交给英语分析器、token 级 `lang`，并 bump `line_token_cache` 版本。建议单独立 ADR / 任务，不塞进本次最小修复。

## 1. 数据流：一行歌词如何变成 `lyric_tokens` 和词频

### 1.1 LRC 行

- `packages/lyric-parser/src/lrc.ts:71` `parseLrcWithStats()` 逐行匹配 `[mm:ss.xxx]`，只做两类排除：
  - 非法行；
  - `isCreditLine()` 命中的 staff 署名行（`packages/lyric-parser/src/lrc.ts:20-35`，模式为「词/曲/编曲/演唱/Lyrics by 等 + 冒号或 by」）。
- **不排除「标题 - 艺人」首行。** ADR-0017 的「后果 → 已知未覆盖」明确写了：首行 `标题 - 艺人`（例：`閃光 - [Alexandros]`）仍是合法歌词句，token 照常计入。0.17.3 change-log 同样记录。
- `packages/indexer/src/index.ts:1006` 音频条目直接调用 `parseLrcWithStats(content, song.songId)`，没有额外的标题行过滤。

### 1.2 字幕行

- `packages/indexer/src/index.ts:989-999` 视频条目调用 `parseSubtitle()`，只取 `role === 'text'` 的正文轨，译文轨不入库。
- **字幕解析器已经产出了 `line.language`（ja/zh/en/other/unknown），但 indexer 映射时把它丢掉了**：只保留 `time` / `rawText` / `endTime`（`packages/indexer/src/index.ts:994-1003`）。
- 因此字幕的语言路由会重新走文本检测 + 歌曲级覆写，而不是使用字幕样式/脚本推断结果。这是后文「纯汉字中文行被覆写成 ja」的相关原因。

### 1.3 歌曲级语种与行级路由

- `packages/indexer/src/index.ts:1046-1054` 对每首歌先用 `detectSongPrimaryLanguage(parsed.lines.map(rawText))` 算歌曲主语种。
- `packages/nlp/src/language.ts:99-114`：含假名行占非空行比例 ≥ 0.3 → `songPrimary='ja'`，否则 `null`。
- `packages/nlp/src/language.ts:70-96` 的 `detectLanguage()` 优先级：
  1. `context.forcedLanguage`（仅分词调试页；索引不得设置）；
  2. 含假名 → `ja`；
  3. 含谚文 → `ko`；
  4. 含汉字 → `zh`，但 `songPrimary === 'ja'` 时覆写为 `ja`；
  5. 含拉丁字母 → `en`；
  6. 其他（纯符号/空白）→ `null`。
- 因此「日文歌中的纯汉字行」会被有意覆写为 `ja`（ADR-0010，为了让 `金輪際` 等日语汉字词不被中文分词器处理）。代价是：**日文视频里的纯汉字中文行也会被覆写为 `ja`**。真实库里能看到中文字幕署名行/中文正文行的日语 token。

### 1.4 选择 tokenizer

- `packages/nlp/src/lindera-analyzer.ts:299-310` `tokenizeLine()` 先 `detectLanguage()`，再 `tokenizeAs(cleaned, lang)`。
- `tokenizeAs()` 按行路由选择：
  - `ja` → 日语 Lindera 词典；
  - `ko` → ko-dic；
  - `zh` → 中文 Lindera 词典；
  - `en` → `analyzeEnglish()`（wink-nlp + lemma）。
- **tokenizer 是整行一个**，不做行内 script 分段。

### 1.5 `lyric_tokens.lang` 与 `pos` 如何写入

- `packages/nlp/src/lindera-analyzer.ts:95-112` `mapJapaneseToken()` 对每个日语 token 返回 `lang: 'ja'`，与 token 字符是否真的是日文无关。
- 同理 `mapKoreanToken` / `mapChineseToken` 固定返回 `ko` / `zh`；`packages/nlp/src/english-analyzer.ts:213` 固定返回 `en`。
- 因此：
  - 日文行里的 `LOVE` / `I` / `yeah` 由日语词典分析；
  - `pos` 是日语词典给的形态素词性。当前 `data/settings.json` 使用 `sudachidict`，拉丁词实测多为 `名詞-普通名詞-一般`；IPADIC 下则常见 `名詞-固有名詞-組織`；
  - `reading` 若词典给出片假名读音，会被转成平假名（如 `My` → `まい`）；若词典字段为 `*`，`reading` 为 `null`。
- `packages/indexer/src/index.ts:1174` `buildRecordsFromTokens()` 在写库前过滤 `isLyricToken`，但**不过滤语种**；`lang` 原样进入 `IndexRecord`。
- `packages/indexer/src/index.ts:1223-1260` `upsertWithDb()` 把 `tokenRecord.lang ?? DEFAULT_ROUTE_LANGUAGE` 写入 `lyric_tokens.lang`。
- `packages/indexer/src/index.ts:1629-1695` `enrichTokens()` 走同一条写入口：真实分析结果按 `token.lang` 写入，仍然继承行路由。

### 1.6 词频派生表

- `packages/indexer/src/wordStats.ts:240-260` `rebuildWordStats()` 只取：
  - `lt.lang IN ('ja', 'en')`
  - `lt.pos != 'unknown'`
  - `lt.base_form != ''`
- 然后 `packages/indexer/src/wordStats.ts:287-295`：
  - 再过一次 `isLyricToken({ base, pos })`；
  - `const lang = row.lang === 'en' ? 'en' : 'ja'`；
  - 日语 reading 用 `COALESCE(NULLIF(lt.reading, '*'), lt.surface)`；英语 reading 恒空。
- `isLyricToken` 的契约是**语言无关**的：只要求词性非记号类、base 去掉长音符/叠字符后含 Unicode `L`/`N`（`packages/core/src/lyric-text.ts:8-19, 49-60`）。拉丁词完全合法，不会因为「不是日文」被挡下。
- `packages/search/src/index.ts:1007-1081` library 查询按 `lang = ?` + `pos_filter = ?` 读 `word_stats_library`；`packages/search/src/index.ts:1085-1168` playlist/media 按 `lang = ?` 读 `word_stats_by_song`。**没有缺语言过滤。**

## 2. 真实索引库只读审计（`data/okashi.sqlite`）

审计方式：`better-sqlite3` 以 `{ readonly: true }` 打开，仅执行 SELECT。当前库由工作区未提交的 ADR-0071 代码重建过，`word_stats_meta.schema_version=1`。

### 2.1 总体分布

| 指标 | 值 |
| --- | --- |
| `lyric_tokens` 总数 | 932,453 |
| `lang='ja'` | 764,884 |
| `lang='ja'` 且 `base_form` 含 `[A-Za-z]` | 14,126（全部为拉丁-only，不含假名/汉字） |
| `lang='en'` | 83,510（83,341 含拉丁） |
| `lang='ko'` | 584 |
| `lang='zh'` | 83,475 |
| `word_stats_library` ja/content 词数 | 25,184 |
| 其中拉丁-only 词数 | 2,503（约 9.9%） |
| ja/content token 总数 | 382,841 |
| 其中拉丁 token 数 | 14,126（约 3.7%） |

### 2.2 用户举例的三条真实行

| base_form | lang | pos | reading | song_id / 原文 | timestamp |
| --- | --- | --- | --- | --- | --- |
| `ADAMAS` | `ja` | `名詞-普通名詞-一般` | `NULL` | `LiSA - ADAMAS` / `ADAMAS (《刀剑神域 Ⅲ》TV动画片头曲) - LiSA (織部里沙)` | 0.76 |
| `ACG` | `ja` | `名詞-普通名詞-一般` | `NULL` | `前田愛 - keep on` / `Keep on　－　日本ACG` | 0.45 |
| `AHEAD` | `ja` | `名詞-普通名詞-一般` | `NULL` | `水木一郎; ボイジャー (voyager) - GO AHEAD~すすめ!ウルトラマンゼロ~` / `GO AHEAD~すすめ!ウルトラマンゼロ~ - ボイジャー (voyager)/水木一郎 (みずき いちろう)` | 0 |

三条都不是「日文歌词中的英文单词」，而是**标题/艺人/来源说明行**。它们含日文，所以 `detectLanguage()` 判 `ja` 是规则内行为；问题在解析层把它们当歌词。

### 2.3 标题行污染的规模

- `timestamp < 1.5` 且原文含 `" - "` 的 `song_lyrics` 行：**1,658 行，覆盖 1,656 首歌**。
- 其中原文含 `song_state.meta_title` 的行：**1,415 行**。
- 这些行贡献的 `lang='ja'` 拉丁 token：**2,094 条（占 14,126 的约 14.8%）**。
- 还有全角破折号形态（如 ACG 的 `　－　`），上面的 `" - "` 查询没有算进去，所以实际标题行数量只会更多。
- 这说明标题行不是个别文件问题，而是批量存在的 LRC 导出习惯。

### 2.4 真正来自混排行歌词的拉丁 token

- 14,126 条 ja 拉丁 token 中，**12,888 条所在行含假名**（其中一部分仍是含日文艺人名的标题行）；扣除 2,094 条早段标题行后，剩余约 **1.2 万条**来自日拉混排的歌词行。
- 高频词：`I`（303 次 / 122 首）、`s`（210 / 111）、`yeah`（192 / 35）、`My`（172 / 81）、`Yes`（155 / 49）、`TA`（150 / 5）……
- 这些词在日语词典下大量落到 `名詞-普通名詞-一般`；`My` 等有 `まい` 读音，`I`、`yeah` 等 reading 为 `NULL`，统计重建时回落为 `base_form` 本身。这正是用户看到的「词性是日语名词、读音/罗马音与词形相同」。

### 2.5 另两个路由假阳性

1. **`containsKana()` 把片假名标点当假名。**
   - `packages/nlp/src/language.ts:40` 的 `RE_KATAKANA` 是 `[\u30A0-\u30FF...]`，其中包含：
     - `U+30A0 ゠`
     - `U+30FB ・`（中点）
     - `U+30FC ー`（长音符）
     - `U+30FD ヽ` / `U+30FE ヾ`
   - 因此 `Trust・Last`、`R・O・M・A・N・T・I・C` 这类纯拉丁/标点行会被判为 `ja`，交给日语分析器。
   - 真实库中能看到 `Trust・Last` 的 token：`Trust` / `Last` 都是 `lang='ja'`。
2. **字幕语言 hint 被丢弃 + `songPrimary='ja'` 覆写纯汉字行。**
   - 真实库中 `lang='ja'` 且所在行「含汉字、无假名」的 token 有 **8,974 条**（覆盖 551 首歌）。
   - 抽样里直接出现中文字幕组署名：`本字幕由诸神字幕组出品，仅供学习交流，禁止用于商业用途`、`更多中日双语字幕，尽在 www.kamigami.org 和微博 @诸神字幕组`，被日语分析器切成 `字幕` / `诸神` / `仅供` 等日语名词 token。
   - 这不全是缺陷（日语汉字-only 歌词也会落在这里），但证实了 `packages/lyric-parser` 已有的 `line.language` 被 indexer 丢弃后，中文行可能被 `songPrimary` 覆写成 `ja`。`.trellis/spec/guides/cross-layer-thinking-guide.md:129` 明确把「Chinese subtitles out of `lang='ja'` word stats」列为红线。

## 3. 根因判定（对应问题的三种假设）

| 假设 | 判定 | 证据 |
| --- | --- | --- |
| A. 日语句中的英文单词被日语分析器当作名词入库 | **成立，主因** | `mapJapaneseToken()` 固定 `lang:'ja'`；12,888 条拉丁 token 在含假名行；`pos` 为 `名詞%`；`wordStats` 的 `content` 口径按 `名詞%` 收下 |
| B. 整行/整曲被错误标 `ja` | **部分成立，但不是主因** | 纯拉丁行仍 `en`（83,510 条 en token）；ADAMAS/ACG/AHEAD 是标题行，行级判 ja 符合规则，但行本身不应是歌词；`・`/`ー` 让少量纯拉丁行误判 ja |
| C. 统计查询缺过滤 | **不成立** | `queryLibraryWordStats` / `queryScopedWordStats` 均 `WHERE lang = ?`；前端缓存 key 含 `language`；worker 请求也带 `lang`。缺的是「statistics language」与「route language」的概念区分 |

更精确的根因表述：

> `lyric_tokens.lang` 记录的是**分词时使用的行路由语种**（`docs/glossary.md` 的 Token / 语种路由定义），不是 token 自身的词条语言。日语词频页把 `lang='ja'` 当成「日文词条」使用，于是日文行里所有由日语分析器产出的拉丁词都被归入日语榜；同时，LRC 标题行和字幕语言 hint 丢失又把非歌词/中文内容送进了日语分析器。

## 4. 与既有 ADR / spec / 测试的关系

| 文档 / 测试 | 关系 |
| --- | --- |
| ADR-0007 两阶段入库 | 阶段一 ja 兜底 token，阶段二 enrich 真实 token；本问题在阶段二真实分析结果中体现，不是兜底残留 |
| ADR-0008 多语言引擎 / 语种路由 | `Token.lang` 是路由语种；整行一个 tokenizer |
| ADR-0010 歌曲级语种覆写 | `songPrimary='ja'` 把纯汉字行覆写为 ja；解释了中文行污染 |
| ADR-0013 词频统计口径 | 原文写「任何口径下都排除 `lang != 'ja'`」；在混排行上，`lang='ja'` 不再等于「日文词条」。需要修订/补充 |
| ADR-0017 歌词文字判定 | **明确保留 ja 行里的拉丁词**（`LOVE` 等是真词）；`isLyricToken` 语言无关。不要为了词频去改 `isLyricToken`，否则搜索/词卡会丢词 |
| ADR-0038 架构收敛 | 统计派生表由索引族重建；规则应落 core/indexer，不在查询层复制 |
| ADR-0054 / 0057 / 0063 / 0064 | 英语 token 合法、英语完整学习面存在；但混合行没有被定义为「一行多语种 token」 |
| ADR-0071 词频物化 | `WORD_STATS_SCHEMA_VERSION` 是派生表失效的唯一版本闸门；改统计 cohort 必须 bump |
| `packages/core/tests/lyric-text.test.ts:104-116` | 已钉住 `LOVE` / `love` / 韩文等是合法歌词 token；本修复不应改这些断言 |
| `packages/indexer/tests/ja-only-token-policy.test.ts:200-210` | 已钉住 `君を想う hello` 按 ja 生成 token；这本身是当前路由契约。**统计侧要单独加断言**，不要改这条 token 契约 |
| `packages/search/tests/word-stats-english.test.ts:261-271` | 已钉住 ja/en 榜单不串；但夹具只有 `愛`（ja）和英语词（en），没有「ja 行里的拉丁 token」这一形态 |
| `docs/glossary.md` Token / 语种路由 | 明确定义 `lang?` 是「引擎语种 ja/ko/zh/en」；这是概念错位的来源 |
| `.trellis/spec/guides/cross-layer-thinking-guide.md:129` | 明确要求 Chinese subtitles 不得进入 `lang='ja'` word stats；当前实现没有完全守住 |

## 5. 最小根因修复建议

### 5.1 先修「统计语言成员」——core + indexer（必须）

**目标**：日语词频只收含日文文字的 base_form；拉丁-only / 谚文-only 等不再进入 ja 榜。保持 `lyric_tokens`、搜索、词卡不变。

建议在 `@okashi/core` 的 word-stats 模块增加一个**独立于 `isLyricToken`** 的谓词：

```ts
// packages/core/src/word-stats.ts
export function isWordStatsWordForLanguage(
  lang: WordStatsLanguage,
  baseForm: string
): boolean
```

建议规则：

- 先 `trim()` + `normalize('NFC')`。
- `ja`：base_form 至少含一个平假名 / 片假名 / 汉字；纯数字保留（不改变 ADR-0017 的「数字保留」口径）；纯拉丁、谚文、西里尔等排除。
- `en`：至少含一个拉丁字母，且不含假名/汉字/谚文；纯数字/符号排除。
- 该函数是**词频统计的 cohort 规则**，不是歌词文字判定；不要合并进 `isLyricToken`，也不要在 `search` 里再写一份 SQL `GLOB`。

在 `packages/indexer/src/wordStats.ts` 的 `rebuildWordStats()` 中，`isLyricToken` 之后、`sourceTokenRows +=` / `insertBySong` 之前加：

```ts
if (!isWordStatsWordForLanguage(lang, row.base_form)) {
  continue;
}
```

这样一次过滤同时作用于：

- `word_stats_by_song`（playlist / media 范围）；
- `word_stats_library`（library 范围）；
- `word_stats_totals`（顶部汇总与占比分母）。

**版本**：`packages/core/src/word-stats.ts:11` 的 `WORD_STATS_SCHEMA_VERSION` 从 `1` 升到 `2`。旧派生表会因 `schema_version` 不符返回 `not_ready`，不会静默展示旧口径。

**层影响**：

- `@okashi/core`：新增谓词 + 单测。
- `@okashi/indexer`：构建时应用 + bump version + 测试。
- `@okashi/search`：**不需要改查询**；它已经按 `lang` 读派生表。
- `@okashi/desktop`：**不需要改** API / handler / UI；只是重建后结果变化。

**代价（必须产品确认）**：日文歌里的英文词会从日语榜消失；在混合行 tokenizer 未改之前，它们也不会进入英语榜（因为它们的 POS/reading 仍是日语）。也就是「不错误归类」优先于「补全到英语榜」。如果产品要求后者，见 5.4。

### 5.2 排除 LRC 标题行——lyric-parser + indexer（必须，针对 ADAMAS/ACG/AHEAD）

**目标**：`标题 - 艺人` / `艺人 - 标题` 这类首行不再进入 `song_lyrics` / `lyric_tokens`。

建议在 `@okashi/lyric-parser` 增加窄规则，而不是在 indexer 里写第二个 LRC 解析器：

- `parseLrcWithStats(content, songId, options?)` 增加可选 `title` / `artist`（可由 indexer 从 `song_state.meta_title/meta_artist` 提供；没有时回退到 `songId` 的 `Artist - Title` 解析）。
- 新增 `isTitleArtistHeaderLine(text, songId, options)`：
  - 只对**最早时间戳 ≤ 2s** 的行生效；
  - 必须含分隔符：` - `、` – `、` — `、`－`、`〜` 等常见形态；
  - 分隔后的任一侧（去空白、去尾随括号说明、case-fold 后）等于/包含 `title`，另一侧等于/包含 `artist`，或标题侧与 `meta_title` 匹配；
  - 至少还要有一条其他非空歌词行，避免「整首歌只有标题行」被清成零歌词；
  - 命中时整行排除，并像 `creditLineCount` 一样增加 `titleLineCount` 供审计。
- 已知覆盖：ADAMAS（`ADAMAS (...) - LiSA (...)`）、ACG（`Keep on　－　日本ACG`）、AHEAD（`GO AHEAD... - ボイジャー...`）、以及 1,415 条 meta_title 匹配的早期行。
- 已知未覆盖：标题被翻译/改写、没有分隔符、或首行不是标题的导出格式；不要用宽泛的「首行含 ` - ` 就丢」规则，误伤真实歌词的风险高于收益。

**为什么放 lyric-parser 而不是只在 indexer**：

- 解析层已经有 `isCreditLine` 的先例；标题行同样是「行角色」问题。
- `grammarSidecar`、`lyricsTimelineFileEditor`、`check-lyrics-grammar` 都复用 `parseLrcWithStats`；如果只在 indexer 过滤，文件解析与 DB 解析会出现两套行集合。
- 代价：去掉标题行会改变 grammar sidecar 的行身份/fingerprint，已有 sidecar 可能显示 `stale`；需要同步跑 `pnpm check:lyrics-grammar` 并接受一次重新生成/过期提示。
- 若担心 parser 公共 API 变大，可把 `parseSongIdFallback` 的 `Artist - Title` 拆分上提到 `@okashi/core`（`songLibraryService` 目前有一份私有实现），避免第二份 songId 解析。

### 5.3 修正假名检测——nlp（小但建议同批）

- 把 `packages/nlp/src/language.ts:40` 的 `RE_KATAKANA` 从「整个 U+30A0–U+30FF 区段」改为：
  - 使用 Unicode script：`\p{Script=Hiragana}` / `\p{Script=Katakana}`；或
  - 显式排除 `\u30A0`、`\u30FB`、`\u30FC`、`\u30FD`、`\u30FE`。
- 这样 `Trust・Last`、`R・O・M・A・N・T・I・C`、`L・O・V・E` 会路由 `en`，不再被日语分析器切成拉丁名词。
- 这是路由修正，会改变搜索/词卡 token，需要 reindex；`line_token_cache` 键含 route，旧 ja 缓存不会被新 en 键命中，不需要全局 bump（但仍建议在 change-log 说明）。
- 它只覆盖「假名标点造成的纯拉丁行误判」，不解决含真实假名的混排行（5.1 才能解决统计口径）。

### 5.4 真正根因（可选，建议单独立 ADR / 任务）

如果产品希望日文歌里的英文词：

- 出现在英语词频榜；
- 在词卡里显示 UPOS / lemma，而不是日语名词；
- 不显示日语读音/罗马音；

则必须做 **token 级语言**，而不是只改统计：

1. 在 `@okashi/nlp` 对混排行按 script 分段：日文段走日语分析器，拉丁段走 `analyzeEnglish()`，保留标点/空白。
2. `Token.lang` 改为 token 自身语种；`line_token_cache` 升版本/引擎 id（因为同一 `ja` 行文本的 token 输出会变化）。
3. `readLearningLineTokenRows` 不能只按行路由单一 `lang` 过滤；日文混合行需要同时返回 ja + en token。
4. 搜索候选、Anki/TTS 的 token 语言、行级 TTS 判定都要重新审视。
5. 这会改变搜索召回和词卡行为，必须过 `pnpm check:search-recall`，并新增 ADR 说明 `lang` 语义从「路由语种」变为「token 语种」或引入独立字段。

**不建议**在本次最小修复里做，因为它会把一个统计口径 bug 扩大成 NLP/缓存/学习面契约变更。

### 5.5 相关但独立：字幕语言 hint

如果同批要守住 `cross-layer-thinking-guide` 的「中文不得进 ja 词频」红线：

- 在 `parseSongForIndex` 的字幕分支保留 `line.language`，把 `SubtitleLanguageHint` 传入 `prepareBatchForCommit`；
- 对高置信度 `ja` / `zh` / `en` hint 优先路由，`unknown` / `other` 回退到 `detectLanguage(songPrimary)`；
- 这样中文样式/中文脚本行不会因为 `songPrimary='ja'` 被覆写成 ja；
- 需要拒绝把 `forcedLanguage`（调试页）用于索引，保持现有红线；
- 加 `pnpm check:subtitle-pairing` 与中日双语字幕夹具。

这是与拉丁词问题同根因的「非日语内容进入 ja」问题，但不是 ADAMAS 三个例子的必要条件；建议作为同批或紧邻任务处理。

## 6. 历史数据与重建要求

### 6.1 如果只做 5.1（统计 cohort）

- 不需要重建 `lyric_tokens`；只需要重建 `word_stats_*`。
- 必须 bump `WORD_STATS_SCHEMA_VERSION`；旧派生表在 bump 后返回 `not_ready`，由索引族 `word-stats` 任务或一次 `rebuild` 重建。
- 但本报告的例子还需要 5.2，所以实际建议全量重建。

### 6.2 如果做 5.2 / 5.3（推荐组合）

- **必须全量 `rebuild`，不能只 `index`。** `index` 只重扫变更文件；未变更的 LRC 不会被重新解析，标题行会继续留在 `song_lyrics`，旧路由 token 也会继续留在 `lyric_tokens`。
- 桌面端走词典页底部的重建入口；CLI 可用 `pnpm dev:cli -- rebuild`（ADR-0038 决策 6 起与桌面端同源解析 `data/settings.json`）。
- `rebuild` 会清空 `lyric_tokens` / `song_lyrics` / `song_state` / `song_subtitles` 后按文件重建；`line_token_cache` 保留。
- 若只改 5.1：可只跑 `word-stats` light 任务；若同批改 5.2/5.3：一次全量 `rebuild` 即可。
- 若将来做 5.4（token 级语言）：必须 bump `LINE_TOKEN_KEY_PREFIX` 或语言 engine id，否则旧 `ja` 缓存会把旧的「整行日语 token」重新灌回库。

### 6.3 重建后只读验收查询

```sql
-- 1) ja 榜不应再有纯拉丁词条
SELECT COUNT(*) AS n
FROM word_stats_library
WHERE lang = 'ja' AND pos_filter = 'content'
  AND base_form NOT GLOB '*[ぁ-んァ-ヶ一-龥]*';
-- 期望 0（若产品决定保留纯数字，可只排除含拉丁字母的项）

-- 2) 标题行应已从 song_lyrics 消失（抽样）
SELECT COUNT(*) AS n
FROM song_lyrics
WHERE song_id = 'LiSA - ADAMAS'
  AND original_text LIKE 'ADAMAS%LiSA%';
-- 期望 0

-- 3) 日语 token 中仍含拉丁的混排词（应只剩真实歌词行，且不再进 ja 词频）
SELECT COUNT(*) AS n
FROM lyric_tokens
WHERE lang = 'ja' AND base_form GLOB '*[A-Za-z]*';
-- 不应再要求为 0；5.1 只在统计派生表过滤，lyric_tokens 仍保留混排词供搜索/行展示

-- 4) 英语榜仍正常
SELECT COUNT(*) AS n FROM word_stats_library WHERE lang = 'en' AND pos_filter = 'content';
```

## 7. 应新增的回归测试

### 7.1 `packages/core`

- 新增 `word-stats-language.test.ts`（或扩充 `word-stats-initial.test.ts`）：
  - `isWordStatsWordForLanguage('ja', '愛') === true`
  - `'かわいい'` / `'コーヒー'` / `'日々'` / `'2025'` → true（若保留数字）
  - `'ADAMAS'` / `'I'` / `'LOVE'` / `'사랑'` / `'hello'` → false
  - `isWordStatsWordForLanguage('en', 'love') === true`，`'don’t'` / `"don't"` → true，`'愛'` / `'사랑'` → false
  - 明确断言：**它不是 `isLyricToken`**；`isLyricToken({ base: 'LOVE', pos: '名詞-固有名詞-組織' })` 仍为 true（ADR-0017 不变）。

### 7.2 `packages/lyric-parser`

- `parse.test.ts` 新增：
  - `[00:00.76]ADAMAS (《刀剑神域 Ⅲ》TV动画片头曲) - LiSA (織部里沙)` + `songId='LiSA - ADAMAS'` → 排除；
  - `[00:00.45]Keep on　－　日本ACG` + `songId='前田愛 - keep on'` → 排除（全角破折号）；
  - `[00:00.00]GO AHEAD~すすめ!... - ボイジャー...` + 对应 songId → 排除；
  - 同一文本出现在 `[00:12.00]` → 保留（不是首部标题行）；
  - 只含标题行的 LRC → 不把歌词清空（保留最后一条或明确返回零行并标记，按产品决定，测试钉住）；
  - 真实歌词 `閃光 - [Alexandros]` 只有在它确实是首部标题行时才排除；`[00:35.92]Blinding lights...` 等不得误伤。

### 7.3 `packages/indexer`

- `word-stats-build.test.ts` 增加夹具：
  - `song-a` 的 `lyric_tokens`：`{ base:'ADAMAS', pos:'名詞-普通名詞-一般', lang:'ja' }`、`I`、`LOVE`；
  - `{ base:'愛', pos:'名詞', lang:'ja' }`；
  - `{ base:'apple', pos:'NOUN', lang:'en' }`；
  - 断言 `word_stats_library` ja/content/all 均无 `ADAMAS` / `I` / `LOVE`；`愛` 仍在；en 的 `apple` 仍在；
  - 断言 `word_stats_by_song` 同样过滤（playlist/media 范围）；
  - 断言 `word_stats_totals` 的 totalCount/wordCount 同步变化；
  - 断言 `word_stats_meta.schema_version` 已升到新版本。
- `ja-only-token-policy.test.ts`：
  - 保留 `君を想う hello` 生成 ja token（当前路由契约不变）；
  - 另测 `Trust・Last` / `R・O・M・A・N・T・I・C` 在 5.3 后路由 en；
  - 另测标题行不再写 `song_lyrics` / `lyric_tokens`。
- 现有 `word-stats-build.test.ts` 的 `source_token_rows=17` 断言若加新夹具会变；用独立夹具或更新期望，不要削弱「过滤后计数」的断言。

### 7.4 `packages/nlp`

- `lindera.test.ts` 增加：
  - `containsKana('Trust・Last') === false`；
  - `containsKana('R・O・M・A・N・T・I・C') === false`；
  - `containsKana('コーヒー') === true`；
  - `detectLanguage('Trust・Last') === 'en'`；
  - `detectLanguage('ー') === null`；
  - `detectSongPrimaryLanguage(['Trust・Last', 'hello']) === null`。

### 7.5 `packages/search`

- 现有 ja/en 隔离测试保留。
- 新增「ja 派生表里即使人为塞入拉丁词，查询层仍按 lang 读；真正的过滤在 indexer 构建」的说明性测试，避免以后误以为查询层漏过滤。
- 若做 5.4 token 级语言，再新增混合行 `buildSearchCandidates` / `searchAny` 回归；本次最小修复不需要。

### 7.6 桌面端 / 集成

- `apps/desktop/tests/word-stats-handler.test.mjs`：请求 `lang:'ja'` 时，派生表含拉丁行也不会返回（用 fixture 断言）。
- `apps/desktop/tests/word-stats-read.test.mjs`：缓存 key 已含 `lang`，无需改；加一条防回归断言，防止未来把 `lang` 从 key 删掉。
- `pnpm check:lyrics-grammar`：标题行排除会改变 grammar sidecar 行集合，必须跑并处理 fixture / stale。
- `pnpm check:subtitle-pairing`：若做 5.5，覆盖中日双语字幕 / 中文署名行不进入 ja token。

## 8. 验证命令

```bash
pnpm --filter @okashi/core test
pnpm --filter @okashi/nlp test
pnpm --filter @okashi/lyric-parser test
pnpm --filter @okashi/indexer test
pnpm --filter @okashi/search test
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:search-recall          # 5.3 / 5.4 改变路由或召回时必须
pnpm check:lyrics-grammar         # 5.2 改变 LRC 行集合时必须
pnpm check:subtitle-pairing       # 5.5 字幕语言 hint 时必须
pnpm --filter @okashi/desktop build
pnpm dev:cli -- rebuild           # 或桌面端重建入口；必须全量
```

真实库重建后建议再跑一次只读审计（同第 6.3 节 SQL），并记录：

- `word_stats_library` ja/content 的 `base_form GLOB '*[A-Za-z]*'` 计数从 2,503 → 0（或产品明确保留的集合）；
- `lyric_tokens` ja 拉丁 token 仍存在（搜索/行学习用），但不再进入 ja 词频；
- en 词频总量不因 ja 过滤而下降；
- 标题行样本（ADAMAS / ACG / AHEAD）不再出现在 `song_lyrics` / `lyric_tokens`。

## 9. 风险与注意事项

1. **产品口径风险**：5.1 会让日文歌里的英文词从日语榜消失，但在 5.4 之前不会出现在英语榜。需要产品明确「宁可不出，也不要错归」还是「必须补到英语榜」。
2. **标题行误伤**：只能用「首部 + 分隔符 + 标题/艺人匹配 + 至少一条其他正文」的窄规则；不要用「首行含 ` - ` 就丢」。建议先在真实库做 1,656 行的只读分类审计，再落规则。
3. **parser 公共 API 影响**：`parseLrcWithStats` 被 grammar sidecar、时间轴编辑器和 `check-lyrics-grammar` 复用；改行集合会改变 sidecar 行身份/fingerprint，已有 sidecar 可能变 `stale`，需要显式验证。
4. **5.3 路由变更影响搜索/词卡**：`Trust・Last` 等从 ja 变 en，`line_token_cache` 会换 key；搜索 golden 必须跑。不要把 `ー` 本身判成日文（纯 `ー` 行应无 token）。
5. **5.4 是契约变更**：token 级 `lang` 会影响 `readLearningLineTokenRows`、Anki/TTS、搜索候选和缓存；必须单独立 ADR + bump cache version，不能作为本次 hotfix 顺手做。
6. **中文行仍可能混入 ja**：5.1 只按「含日文文字」判断，汉字-only 中文词仍会通过；真正修复需要 5.2（标题行）+ 5.5（字幕 hint）+ 可能的歌曲级语言策略。不要把 5.1 当成中文污染的完整修复。
7. **不要把 `isLyricToken` 改成语言过滤器**：它同时服务搜索与行学习，ADR-0017 明确保留 ja 行拉丁词；改了会静默改变搜索召回和词卡，而统计问题仍然存在。
8. **重建成本**：全量 rebuild 会重新解析全部歌词/字幕，并重建 `word_stats_*`；当前真实库统计重建约 12.5s（ADR-0071），全量索引更久。重建期间沿用既有「重建中」状态，不要在主进程同步跑。

## 10. Caveats / Not Found

- 本次未运行产品测试、构建或真实重建；所有真实库数字来自只读 SELECT，数据库可能随后续任务变化。
- 真实库中 `line_token_cache` 同时存在旧版 `lindera-v5` / `v6` / `v8` 键；当前 `lyric_tokens` 是当前工作区代码与词典的结果，但个别 token 的缓存来源无法从库里反查。结论以 `lyric_tokens` / `word_stats_library` 实际行为为准。
- 没有找到「标题 - 艺人」行的既有回归测试；ADR-0017 / 0.17.3 只把它列为已知未覆盖。
- 没有找到「日文行内拉丁 token 不应进入日语词频」的既有测试；现有 `word-stats-english` 夹具只有纯 ja / 纯 en 两种形态。
- 没有 ADR 明确定义「词频语言 = 词条语言」还是「词频语言 = 行路由语言」；本报告按用户可见语义（日语榜应是日文词条）提出修复，正式落地应补 ADR-0013/0017 修订或新 ADR。
- 未精确区分 8,974 条「汉字-only ja token」中多少是合法日语汉字词、多少是中文行；需要先做标题/字幕 hint 修复后再按语言 hint 统计。

## 11. 追加评估：token 级重分类为 `en` + 英语分析器重解析（2026-11-20）

### 11.1 结论

这是**语义上最正确、但不是最小修复**的方案。它能把日文混排行里的拉丁词变成真正的英语 token（UPOS / lemma / 无读音），但会改变 `lyric_tokens.lang` 的既有语义（从「行路由语种」变成「token 语种」），波及缓存、搜索、词卡、Anki/TTS、词频和远程投影。建议单独立 ADR / 任务；不要和本次「日语榜过滤 + 标题行排除」hotfix 混在一起。

### 11.2 必须改动的文件（实现层）

| 文件 | 需要改什么 | 风险点 |
| --- | --- | --- |
| `packages/nlp/src/lindera-analyzer.ts` | `tokenizeLine()` / `tokenizeAs()` 增加混合脚本分段：日文段走 Lindera，拉丁段走 `analyzeEnglish()`；token 的 `lang` 按自身段写入 | 行内标点/空白归属、连续拉丁串、`I'm`/`don't` clitic、`D/N/A` 这类用 `/` 分隔的标题式写法 |
| `packages/nlp/src/language.ts` | 提供 `splitScriptRuns()` / `containsKana` 修正；`detectLanguage` 仍用于行级路由 | 汉字段无法区分日语汉字与中文；不要把 `・`/`ー` 当假名 |
| `packages/nlp/src/english-analyzer.ts` | 复用现有 `analyzeEnglish()`；必要时批量接口 | wink 模型常驻内存；逐小段调用会增加开销 |
| `packages/nlp/src/search-candidates.ts` | 若查询侧也要支持混合输入，调整候选合并；只改索引侧则可不改 | 改 query 候选会动 `pnpm check:search-recall` golden |
| `packages/indexer/src/index.ts` | `lineTokenKey()` 前缀 bump（旧 ja 缓存必须失效）；`buildRecordsFromTokens()` / `enrichTokens()` / 远程投影都接受混合 token | `rebuild` 不清 `line_token_cache`，不 bump 会把旧整行 ja token 重新灌回；`dictKindForRoute('ja')` 仍是 ja 词典，混合输出变化也必须由版本键隔离 |
| `packages/indexer/src/remote.ts` | 远程投影复用同一 `lineTokenKey` / 写入口 | 远程歌词与本地必须同时生效，避免两套 token 口径 |
| `packages/indexer/src/wordStats.ts` | 一般不需要额外过滤；但 `WORD_STATS_SCHEMA_VERSION` 必须 bump | 旧派生表仍按旧 token 构建；不 bump 会继续展示旧榜单 |
| `apps/desktop/src/main/services/lineTokenLookup.ts` | `readLearningLineTokenRows()` 不能再按行路由单一 `lang` 过滤；日文混合行需要返回 ja + en token，或改为按 token 语言逐条返回 | 当前 SQL 是 `WHERE lang = ?`；不改会让混合行里的英文 token 从词卡消失 |
| `apps/desktop/src/main/services/metadataRomaji.ts` | 检查 `TOKEN_LEARNING_NLP_LANGUAGES` 过滤后的罗马音拼接 | 英文 token reading 为空，不应产出假名/罗马音；行级罗马音仍按 ja |
| `apps/desktop/src/main/services/searchEngine.ts` / `queryHandlers.ts` | 搜索命中 token 的 `lang` 现在可能是混合的；确保响应形状 / 高亮 / Anki 入口按 token lang 判断 | 现有 `SearchHitItem.tokens` 已带 `lang`；不要按行级 language 覆盖 |
| `packages/core/src/nlp-scope.ts` | 一般不改；`INDEXED_NLP_LANGUAGES` 已含 en | 不要把 `Token.lang` 的新语义和「完整学习面」常量混用 |
| `packages/core/src/word-stats.ts` | 若 token lang 已正确，5.1 的 script 过滤可保留为兜底，或仅在 `ja` 侧保留标题/中文防污染 | 不要因为 token 级修复就删除统计侧防线；中文汉字仍无法只靠 script 区分 |
| `docs/adr/*` | 新 ADR 或修订 ADR-0008/0010/0017/0054/0057/0063/0064 | 必须明确 `lyric_tokens.lang` 是 token 语种还是行路由；否则下一轮又会出现第二份解释 |

### 11.3 兼容风险

1. **缓存兼容（高）**：`line_token_cache` 的 ja 键会命中旧的「整行日语 token」结果。必须 bump `LINE_TOKEN_KEY_PREFIX`（`packages/indexer/src/index.ts:144`）或给混合路由加独立版本段；否则 `rebuild` 后会从旧缓存恢复污染数据。
2. **搜索召回/排序（中高）**：拉丁 token 从 ja 变 en 后，`base_form` 可能由日语词典形变为英语 lemma；`searchAny` 的命中、排序、`primaryBaseForms`、Anki 高亮都会变化。索引侧改动本身不一定改候选 golden，但真实搜索结果会变，必须做搜索回归。
3. **行学习面（高）**：`readLearningLineTokenRows` 以行路由 `language` 过滤。日文行里 lang=en 的 token 会被隐藏；改成混合返回后，词卡会出现英语 UPOS / 英语 TTS / 英语 Anki 入口。需要产品确认：日文行里的英文词是否允许走英语完整学习面。
4. **词频口径（中）**：日语榜会自然少掉拉丁词；英语榜会开始出现日文歌里的英文词。`I` / `yeah` / `My` 等多为 `PRON` / `INTJ`，默认英语 `content` 口径仍不会显示；`LOVE` 等可能进入英语实词榜。`totalCount` / `totalWords` 会变化。
5. **Anki / TTS（中）**：`TokenDetail` / 制卡入口按 token.lang 判定；混合行会出现「同一行既有日语词卡又有英语词卡」。整句 TTS 仍应按行路由 ja；单词 TTS 按 token lang 分流，需确认 UI 文案。
6. **性能（中）**：每个拉丁段一次英语分析；14k token 规模可接受，但 wink 模型常驻 + 逐段调用会增加 enrich 时间。建议按行批量/合并连续拉丁段。
7. **中文歧义（高，无法靠本方案解决）**：汉字段仍无法区分日语汉字词与中文行；`songPrimary='ja'` 仍会把中文纯汉字行交给日语分析器。必须另做字幕 `line.language` 传递 / 标题行排除，否则「日语榜干净」仍不完整。
8. **缓存键与词典切换（中）**：混合行输出同时依赖 ja 词典和英语分析器版本；现有 key 只带 ja 词典 id。若未来英语模型升级，ja 混合缓存不会自动失效；需要把 mixed-engine 版本纳入 key，或接受 bump 前缀。
9. **远程投影（中）**：本地与远程共用 `lineTokenKey` / `buildRecordsFromTokens`；漏改一处会出现同一首歌本地/远程 token 语种不一致。
10. **回滚（中）**：代码回滚后旧前缀缓存仍在；若已用新前缀重建，回滚后需要再 rebuild 才能恢复旧口径。统计派生表还要按 `WORD_STATS_SCHEMA_VERSION` 处理。

### 11.4 落地顺序建议

1. **先做 hotfix**：5.1 统计 cohort + 5.2 标题行排除 + `WORD_STATS_SCHEMA_VERSION` bump；全量 rebuild。用户可见的 ADAMAS/ACG/AHEAD 和 `I`/`yeah` 立即从日语榜消失。
2. **再立 ADR / 任务**：token 级混合语种。必须先定义：
   - `lyric_tokens.lang` 的正式语义；
   - 日文行内英文词是否进入英语词频 / 英语词卡 / 英语 Anki/TTS；
   - 缓存版本键如何同时覆盖 ja 词典与英语分析器。
3. **实现后验证**：`pnpm check:search-recall`（候选）、`packages/indexer` 混合行夹具、`packages/search` 命中回归、`apps/desktop` 行词卡/Anki/TTS 冒烟、全量 rebuild + enrich 后真实库只读对比。

### 11.5 对本次任务的最小建议

不要在本次 `11-20-word-stats-perf-initial-filter` 里做 token 级重分类。它会把一个统计页缺陷扩大为 NLP 契约/缓存/学习面变更，且无法解决中文汉字-only 行；先落 5.1 + 5.2，token 级方案另开任务。
