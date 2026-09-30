# 修复视频字幕配对的复合语言后缀 scjp / tcjp

## Goal

让视频根内**采用复合语言后缀命名**的外挂字幕（`.scjp.ass` / `.tcjp.ass` 等）能与视频正确配对，
从而产生视频条目、入库歌词行、可被搜索命中。

用户价值：`Y:\夸克网盘\アニメ\[DBD-Raws][【我推的孩子】]…` 这类发布在当前版本下
**一条都搜不到**（11 集视频全部无字幕），修复后才可用。

## Background（已由仓库与实机证据确认）

### 触发场景

- 配置：`data/settings.json` 的 `videoDirs` 已含该 Y: 盘目录（不是配置问题）。
- 该目录实测：12 个目录 / 184 个文件 / 13 次 `readdir` **0 失败**、
  `Dirent` 判型 **0 个无法判型**、抽样 6 个文件 `stat` **全部 1ms 成功**。
- ⇒ **文件系统层完全健康**，「alist 网络挂载盘」不是根因；熔断器与「宁漏勿误」均未触发。
- 取证脚本：`outputs/probe-15-alist-network-drive-scan.mjs`、`outputs/probe-15b-subtitle-name-shapes.mjs`。

### 真根因

该发布的 22 份字幕**全部**是 `.scjp.ass`（简体+日语）/ `.tcjp.ass`（繁体+日语）：

```
[DBD-Raws][【我推的孩子】][01][1080P][BDRip][HEVC-10bit][FLAC].scjp.ass   ← 字幕
[DBD-Raws][【我推的孩子】][01][1080P][BDRip][HEVC-10bit][FLAC].mkv        ← 视频（基名无后缀）
```

而 `packages/indexer/src/scanner.ts`：

| 位置 | 现状 | 后果 |
| --- | --- | --- |
| `:126` `SUBTITLE_LANGUAGE_SUFFIXES` | 只列单后缀 `chs/cht/sc/tc/zh/ja/jp/jpn/chi/eng` | 不含 `scjp` / `tcjp` |
| `:176-182` `subtitleLanguageSuffix()` | `TRAILING_DOTTED_TOKEN_REGEX` 取末位 token，**必须整体命中白名单**才返回 | `scjp` → `null` |
| `:191-197` `normalizeSubtitleLanguageSuffix()` | 后缀为 `null` 时原样返回 | 字幕键 `…[flac].scjp` ≠ 视频键 `…[flac]` |
| `:521-526` 字幕归组 | `videoByBaseKey` 里找不到该键 → 按孤儿丢弃（R3.5） | **22 份字幕全丢** |
| `:538-563` 视频成条目 | 只遍历 `subtitlesByVideoKey` | **46 个视频不产生任何条目** |

⇒ 无条目 → 无字幕行入库 → 搜不到。**配对成功 0 份**（实测）。

### 对照组（证明变量是命名形态，不是盘的类型）

`F:\Videos\[SweetSub&VCB-Studio] Oniichan ha Oshimai! [Ma10p_1080p]`（本地盘）用
`.chs.ass` / `.cht.ass` 单后缀 → 在白名单内 → 配对正常 → 搜得到。

### 被推翻的注释假设

`scanner.ts:188-190` 写着：

> 只剥一层：`Show.ja.chs.ass` 这种双后缀不在真实发布形态里，不猜测

⇒ **该假设与真实发布形态不符**（DBD-Raws 的外挂就是 `scjp`/`tcjp`）。本任务须一并纠正该注释与其依据。

### 规模说明

该目录 46 个 `.mkv` 中只有 **11 集**有字幕；`menu/`、`NCOP&NCED/`、`PV/`、`特典映像/`、
`Scans/`、`Fonts/` 下的视频/图片本身无字幕。修好配对后**可入库的只有这 11 集**，
其余 35 个视频仍不入库 —— 这是既有设计（R3.5：无字幕的视频不成为条目），**不是缺陷**。

## Requirements

- **R1** 末位语言后缀 token 应支持**复合形式**：只要该 token 能由已知语言码**完全切分**
  （如 `scjp` → `sc` + `jp`、`tcjp` → `tc` + `jp`），即认定为语言后缀并剥离。
  ⇒ 判定方式为「可完全切分」（**已决策**），**不是**枚举白名单、**不是**前缀式配对。
  切分须**最长优先 + 回溯**：`jpn` 必须切成 `['jpn']`，不得因 `jp` 是其前缀而切成 `jp` + `n`。
- **R2** 仍然**只剥一层**：不得递归剥离（`Show.ja.chs` 不应被剥成 `Show`），
  以避免把标题里本来就有的点分片段反复吃掉。
- **R3** 非语言 token 一律**不剥**：`show.5`、`show.01`、`show.pv` 等行为必须与改动前**完全一致**。
- **R4** 首选字幕排序对复合后缀须给出**确定**结果，且与 ADR-0027 §4 既有语言优先级**同构**。
  复合码按**优先级向量**比较（不是压成单一标量），完整序为：
  `.ja/.jp` > `.scjp` > `.tcjp` > `.chs/.sc/zh` > `.cht/tc` > 无后缀 > 其他（如 `eng`）。
  实现约束：`eng` 在切分集合内但不在 rank 表内，必须仍落「其他」档。
  另：这两个函数是**对外导出的公开 API**（仓内唯一调用点在视频字幕归组；音频侧不经过它们），
  故「`.ass` > `.srt`」与「无后缀」两档既有排序不得因本次改动而变（向后兼容，非音频侧共用）。
- **R5** 剥离函数 `normalizeSubtitleLanguageSuffix()` 是**导出函数**，其对外语义变化必须由单测覆盖
  （`packages/indexer/tests/subtitle-pairing.test.ts`）。
- **R6** `scanner.ts:188-190` 的注释与其「双后缀不在真实发布形态里」的论断必须更正，
  并把真实反例（`scjp`/`tcjp`）写进去。
- **R7** 配对口径变更后需要一次**重建索引**（`pnpm dev:cli -- rebuild` 或桌面端「保存并重建」）；
  **不涉及 schema 迁移**（无列名/表名变化，无新列）。
- **R8** 不配视频目录时（`videoDirs` 为空）的扫描路径、耗时与音频侧结果必须与改动前一致。
- **R9** 若涉及 ADR 措辞，须同步更新 `docs/adr/0027-*.md` §4 与 `AGENTS.md` 的对应验证条款。

## Acceptance Criteria

- [ ] **AC1** 对 `.scjp.ass` / `.tcjp.ass`，`normalizeSubtitleLanguageSuffix()` 返回视频基名
      （剥掉整个 token，含点）。
- [ ] **AC2** `packages/indexer/tests/subtitle-pairing.test.ts:76` 既有断言
      「`show.5` 不被剥」继续通过；新增断言覆盖 `scjp` / `tcjp` / 反序（如 `jpsc`）。
- [ ] **AC3** 对真实目录跑扫描，**配对成功 ≥ 11 份**（原为 0），无字幕视频数由 46 降至 ≤ 35。
- [ ] **AC4** `pnpm --filter @okashi/indexer test` 与 `pnpm typecheck` 通过。
- [ ] **AC5** 首选字幕在 `[01]` 这一类（同时存在 `.scjp.ass` + `.tcjp.ass`）上**确定选中 `.scjp.ass`**，
      且该结果由 R4 的向量序推导而来，**不依赖路径字典序的巧合**；
      新增断言 `['show.ja.ass','show.scjp.ass'] → show.ja.ass` 与
      `['show.scjp.ass','show.ass'] → show.scjp.ass`（无后缀不得压过双语轨）。
- [ ] **AC6** 不配 `videoDirs` 时扫描结果与改动前逐一相等（回归）。
- [ ] **AC7** 实机重建后，11 集视频可被搜索命中（走一次桌面端「保存并重建」+ 搜索验证）。

## Out of Scope

- 让无字幕的视频（`menu` / `PV` / `特典映像` 等）也能入库 —— 属既有设计。
- 按文件名猜测字幕是"简体轨"还是"日语轨"，或据此拆分同一文件内的多语言轨
  （样式族判角色已有 ADR-0029 的既有路径，本任务不动）。
- 改动 `song_subtitles` 表结构或媒体身份规则（`video:` 前缀、`songId` 以视频为基准）。
- 任何与网络盘/挂载驱动相关的改动。

## Key Decisions

| 决策 | 选择 | 备选与否决理由 |
| --- | --- | --- |
| 复合后缀判定 | 末位 token「可由已知语言码**完全切分**」即认定为语言后缀 | ① 枚举白名单（只加 `scjp`/`tcjp`）改动最小，但下一个发布形态 `chsjp`/`jpsc` 会原样再踩一次；② 前缀式配对（字幕键以视频键开头即可）能覆盖 `[SCJP]` 等非点分形态，但把「相等」判定放宽，误配风险与测试面更大 |
| 剥离层数 | 仍**只剥一层**（不递归） | 递归会把 `Show.ja.chs` 吃成 `Show`，削弱配对的相等语义；真·双层后缀真实发布未见，判为 out of scope |
| 语言优先级表达 | 复合码按**向量**比较（`[0,1]` vs `[0,2]`） | 压成单一标量时 `scjp`/`tcjp` 都会落入「其他」档，比「无后缀」还低，且两者同值只能靠字典序分胜负 |
| 是否需要 schema 迁移 | **不需要** | `song_subtitles.lang_suffix` 是 TEXT；无列/表变更，不触达 ADR-0030 自愈路径 |

## Blocking Open Questions

（空 —— 无阻塞项，可进入实现）

## Notes

- 保持 `prd.md` 只写需求、约束与验收；技术设计放 `design.md`，执行清单放 `implement.md`。
