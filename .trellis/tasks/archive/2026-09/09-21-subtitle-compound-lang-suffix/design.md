# design.md — 复合语言后缀配对

## 1. 边界与改动面

| 类别 | 文件 | 改动 |
| --- | --- | --- |
| 产品代码（唯一） | `packages/indexer/src/scanner.ts` | `:122-144` 语言码表与 rank 表、`:176-182` `subtitleLanguageSuffix()`、`:206-236` `pickPrimarySubtitle()` 的比较器 |
| 单测 | `packages/indexer/tests/subtitle-pairing.test.ts` | 新增复合后缀断言；既有断言保持不动 |
| 取证 | `outputs/probe-15-alist-network-drive-scan.mjs` | 改为**调用真实代码**（`@okashi/indexer` 的 `scanLibrary`），并做旧行为对拍 |
| 文档 | `docs/adr/0027-media-model-generalization.md` §4、`AGENTS.md`、`change-log/0.32.3.md` | 口径说明 + 回归条款 + 版本记录 |

**明确不动**：`packages/indexer/src/index.ts`（入库链）、schema（无列/表变更）、`
song_subtitles` 表结构、媒体身份规则（`video:` 前缀 / `songId` 以视频为基准）、
查询与展示链、`packages/lyric-parser`（字幕解析）。

## 2. 契约改动

### 2.1 后缀判定：从「枚举 token」改为「可完全切分」

现状（`scanner.ts:126,176-182`）：

```ts
const SUBTITLE_LANGUAGE_SUFFIXES = new Set(['chs','cht','sc','tc','zh','ja','jp','jpn','chi','eng']);
function subtitleLanguageSuffix(baseKey) {
  const m = TRAILING_DOTTED_TOKEN_REGEX.exec(baseKey);   // /\.([a-z0-9]+)$/
  return m && SUBTITLE_LANGUAGE_SUFFIXES.has(m[1]) ? m[1] : null;
}
```

`scjp` / `tcjp` 不在集合里 → 返回 `null` → 不剥 → 配对失败。

改为**切分判定**（新增内部函数，不导出）：

```ts
// 返回 token 的完整切分（语言码序列）；无法完全切分则 null。
// 最长优先 + 回溯：jpn → ['jpn']（不能切成 jp + n）；scjp → ['sc','jp']
function segmentLanguageCodes(token: string): string[] | null
```

- 语言码集合 `SUBTITLE_LANGUAGE_SUFFIXES` **保留现名与现值**（仍是判定用的原子码表）。
- 切分必须**完全消耗** token；有任何剩余字符即判失败 → 返回 `null`。
- `subtitleLanguageSuffix()` 语义变为：末位 token 可完全切分则返回**整个 token**（`scjp`），否则 `null`。
  ⇒ `song_subtitles.lang_suffix` 落库值对复合后缀是 `scjp`/`tcjp`（TEXT 列，无需迁移）。
- `normalizeSubtitleLanguageSuffix()` 切片逻辑不变（`slice(0, -(token.length + 1))`），
  **只切一层**：`Show.ja.chs` → 末位 `chs` 可切分 → 剥得 `Show.ja`，**不再继续剥**。

**为什么最长优先 + 回溯是必须的**：`jp` 是 `jpn` 的前缀，贪心最短会把 `jpn` 切成 `jp` + `n`（`n` 不是码）而误判失败。

### 2.2 首选排序：语言优先级向量化

现状 `rankOf()` 把语言优先级压成一个标量；复合码在 `SUBTITLE_LANGUAGE_RANK` 里查不到 →
落入 `SUBTITLE_LANGUAGE_RANK_OTHER = 4`，**比「无后缀」的 rank 3 还低**，且 `scjp` 与 `tcjp` 同值，
胜负只能靠路径字典序 —— 巧合正确、语义错误（若同目录另有 `.ass` 无后缀，会选它而丢掉中日双语轨）。

改为：

```ts
// 切分出的各码 → rank 向量，升序排列；无后缀 → [NONE]；切分不出的码 → OTHER
function languageRankVector(baseKey: string): number[]
```

| 输入后缀 | 切分 | 向量 |
| --- | --- | --- |
| `.ja` | `['ja']` | `[0]` |
| `.scjp` | `['sc','jp']` | `[0,1]` |
| `.tcjp` | `['tc','jp']` | `[0,2]` |
| `.chs` | `['chs']` | `[1]` |
| `.cht` | `['cht']` | `[2]` |
| 无后缀 | — | `[3]` |
| `.eng` | `['eng']` | `[4]`（`eng` 不在 rank 表 → `OTHER`） |

比较器（`pickPrimarySubtitle` 内，按序）：

1. `formatRank` 升序（`.ass`=0 < `.srt`=1 < 其他=2）—— **不变**
2. `languageRanks` 逐元素比较，**短前缀先于长前缀**：`[0] < [0,1] < [0,2] < [1] < [2] < [3] < [4]`
3. `filePath` 字典序 —— **不变**

⇒ 结果：`.ja` > `.scjp` > `.tcjp` > `.chs` > `.cht` > 无后缀 > 其他。
与 ADR-0027 §4 既有「`ja/jp` > `chs/sc/zh` > `cht/tc` > 无后缀 > 其他」**同构**，
且为本目录给出确定解：`scjp` 胜 `tcjp`（不再依赖字典序巧合）。

⚠️ `SUBTITLE_LANGUAGE_RANK_NONE` / `_OTHER` 两个常量保留；
`OTHER` 仍由「码在切分集合里但不在 rank 表里」（目前只有 `eng`）触达，**不得删除**。

## 3. 数据流

改动只落在配对链的**一步**上：

```
readdir(withFileTypes) → 文件路径
  → buildRelativeBaseKey()                        （不变）
  → normalizeSubtitleLanguageSuffix()             ★ 本次改动
  → videoByBaseKey.has(videoKey) ? 归组 : 丢孤儿    （不变）
  → pickPrimarySubtitle()                         ★ 本次改动（排序）
  → candidates → stat → song_state / song_lyrics / song_subtitles（全部不变）
```

入库链、查询链、展示链**零改动**。

## 4. 兼容性与迁移

- **无 schema 变更** → 不触达 ADR-0030 的改名自愈路径，不需要写迁移。
- **旧库无脏数据**：修复前这 11 集**根本没进过库**（配对成功 0 份），重建后是纯新增；
  不存在「有错误条目要清理」的情形。
- **需要一次重建索引**（R7）：`pnpm dev:cli -- rebuild` 或桌面端「保存并重建」。
  ⚠️ CLI 裸跑不读 `data/settings.json`（会清空索引），须走桌面端入口。
- **音频侧零影响**：`.lrc` 配对完全不经过改动的两个函数（AC6 覆盖）。
- `song_subtitles.lang_suffix` 对复合后缀落 `scjp`/`tcjp`：该表是**纯诊断表**、不参与任何查询路径
  （ADR-0027 §4），值的变化无消费方。

## 5. 取舍

| 决策 | 选择 | 理由 | 代价 |
| --- | --- | --- | --- |
| 后缀判定 | 「可完全切分」而非枚举 token | 一次覆盖 `scjp`/`tcjp`/`jpsc`/`chsjp`/`chtjp` 等任意组合；枚举法每次都要为新发布形态打补丁（本 bug 就是这么来的） | 极小概率把「恰好由语言码拼成」的标题片段当后缀（已由「只剥一层」压到最低） |
| 剥离层数 | 仍只剥一层 | 递归剥会把 `Show.ja.chs` 吃成 `Show`，配对"相等"判定被削弱 | 真·双层后缀（`Show.ja.chs.ass`）仍配不上；真实发布未见，判为 out of scope |
| rank 表达 | 向量化 | 复合码无单一标量语义；向量化后 tiebreak 有确定解，且与既有优先级同构 | 比较器从「元组比较」变成显式函数 |
| 前缀式配对 | 不做 | 配对靠「键相等」，放宽为前缀会引入误配（`Show.ass` 会吃掉 `Show.chs.ass` 之外的无关文件） | `[SCJP]` / `chs&jpn`（含非 `[a-z0-9]`）仍不支持，另立任务 |

## 6. 运维与回滚

- **回滚**：`git revert` 即可，纯代码改动、无 schema 变化 → **不需要**回滚数据库。
  回滚后重跑一次 rebuild，让视频条目回到「不入库」状态。
- **风险文件**：`scanner.ts` 的 `pickPrimarySubtitle()` / `normalizeSubtitleLanguageSuffix()` 是
  **对外导出的公开函数**（仓内唯一调用点分别是视频字幕归组 `:635` 与 `:612`；**音频侧不经过它们**，
  见 §4）。比较器重写必须保持「无后缀 → `[3]`」与「`.ass` > `.srt`」两个既有行为 ——
  `subtitle-pairing.test.ts:81-89` 的 7 条断言是护栏。
  ⓘ 规划期曾把该风险描述为「被音频侧共用」，**该归因有误**（grep 实测音频侧不调用这两个函数）；
  结论（不得破坏既有行为）不变，理由是**对外 API 的向后兼容**而非音频侧共用。已由 `trellis-check` 发现并更正。

## 7. 验证策略

| 层 | 手段 | 判据 |
| --- | --- | --- |
| 纯函数 | `subtitle-pairing.test.ts` 新增断言 | `normalizeSubtitleLanguageSuffix('show.scjp') === 'show'`；`scjp`/`tcjp`/`jpsc`/`jpn` 正例；`show.5`/`show.01`/`show.pv`/`show.720p` 反例 |
| 排序 | 同上 | `['show.scjp.ass','show.tcjp.ass']` → `scjp`；`['show.ja.ass','show.scjp.ass']` → `ja`；`['show.scjp.ass','show.ass']` → `scjp` |
| 端到端配对 | `scanLibrary({videoDirs:[root]})` | 合成树：1 mkv + `scjp.ass` + `tcjp.ass` → `songs.length === 1`、`subtitleFiles.length === 2`、首选 `.scjp.ass` |
| 真实目录 | 改造后的 `probe-15`，**import `@okashi/indexer` 的 `scanLibrary`** | 配对成功 **≥ 11**（原 0）；无字幕视频 ≤ 35 |
| 对拍 | 把旧实现临时放回，跑同一探针 | 探针必须**变红**（配对 0 份）——证明它抓得住本 bug（项目既有惯例） |
| 回归 | `pnpm --filter @okashi/indexer test`、`pnpm typecheck` | 全绿；不传 `videoDirs` 时结果与改动前逐一相等 |
| 实机 | 桌面端「保存并重建」+ 搜索 | 11 集可命中（**需用户配合**） |

⚠️ **探针当前是「同口径的独立实现」，只证明了目录现状、不能证明修复生效**；
本任务的验收要求它改为调用真实代码 —— 这是 `implement.md` 的第 5 步。
