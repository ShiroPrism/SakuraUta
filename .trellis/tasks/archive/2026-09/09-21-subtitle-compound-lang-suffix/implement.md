# implement.md — 复合语言后缀配对

> 顺序执行；每步给出可观察的验收点。**改动集中在 `packages/indexer/src/scanner.ts` 一个文件**，
> 回滚点单一（`git checkout -- packages/indexer/src/scanner.ts`）。

## 前置

- [ ] **P0** 确认需求决策已记录：复合后缀采用「可完全切分」判定（用户已选），
      不采用枚举白名单、不做前缀式配对。

## 实现

- [ ] **S1 语言码切分**
  在 `packages/indexer/src/scanner.ts` 新增内部函数 `segmentLanguageCodes(token): string[] | null`：
  以 `SUBTITLE_LANGUAGE_SUFFIXES` 为原子码集合，**最长优先 + 回溯**，要求完全消耗 token。
  - 正例：`scjp`→`['sc','jp']`、`tcjp`→`['tc','jp']`、`jpsc`→`['jp','sc']`、
    `chsjp`→`['chs','jp']`、`jpn`→`['jpn']`（**不得**切成 `jp`+`n`）、`eng`→`['eng']`
  - 反例：`5`、`01`、`pv`、`720p`、`x265`、`scn`、`jap` → `null`
  - 验收：`node` REPL 或单测直接调用（导出与否自定，若导出则加入 `scanner.ts` 的 export 列表）

- [ ] **S2 后缀判定接入**
  `subtitleLanguageSuffix()`（`:176-182`）改为：末位 token 能完全切分则返回**整个 token**，否则 `null`。
  **保留** `TRAILING_DOTTED_TOKEN_REGEX` 与 `SUBTITLE_LANGUAGE_SUFFIXES` 现值。
  `normalizeSubtitleLanguageSuffix()` 切片逻辑不动（`slice(0, -(token.length + 1))`）→ **仍只剥一层**。
  - 验收：`normalizeSubtitleLanguageSuffix('show.scjp') === 'show'`；
    `normalizeSubtitleLanguageSuffix('show.ja.chs') === 'show.ja'`（不递归）

- [ ] **S3 更正被推翻的注释**（`scanner.ts:188-190`）
  现注释断言「`Show.ja.chs.ass` 这种双后缀不在真实发布形态里」——**已被现实推翻**。
  改写为：只剥一层是**刻意的**；但末位 token 允许是**语言码组合**（`scjp`/`tcjp`），
  并写明真实反例来源（DBD-Raws 双语外挂）。
  验收：注释中不再出现「双后缀不在真实发布形态里」这一错误论断。

- [ ] **S4 首选排序向量化**
  新增 `languageRankVector(baseKey): number[]`（切分出的码 → rank，升序；无后缀 → `[NONE]`；
  切分失败 → 不适用）。重写 `pickPrimarySubtitle()` 的比较器（`:211-233`）为显式三步：
  ① `formatRank` 升序；② `languageRanks` 逐元素比较、**短前缀先于长前缀**；③ `filePath` 字典序。
  **保留** `SUBTITLE_LANGUAGE_RANK_NONE` / `_OTHER`（`eng` 仍走 `OTHER`）。
  - 验收：`scjp` > `tcjp` > 无后缀的排序在本目录给出**确定解**，不依赖字典序巧合

- [ ] **S5 补单测**（`packages/indexer/tests/subtitle-pairing.test.ts`）
  - `normalizeSubtitleLanguageSuffix`：新增 `scjp` / `tcjp` / `jpsc` / `jpn` 正例，
    `show.5` / `show.01` / `show.pv` / `show.720p` 反例，`show.ja.chs` 只剥一层
  - `pickPrimarySubtitle`：新增 `['show.scjp.ass','show.tcjp.ass'] → scjp`、
    `['show.ja.ass','show.scjp.ass'] → ja`、`['show.scjp.ass','show.ass'] → scjp`
  - `scanLibrary` 端到端：`scjp.ass` + `tcjp.ass` + `.mkv` → 1 候选 / 2 字幕记录 / 首选 `scjp`
  - ⚠️ **不得修改** `:73-79` 与 `:81-89` 的既有断言（它们是 S4 的护栏）

## 验证

- [ ] **V1** 单测：`node node_modules/tsx/dist/cli.mjs --test "packages/indexer/tests/*.test.ts"`
- [ ] **V2** 类型与门禁：`pnpm typecheck`
- [ ] **V3** 包产物刷新（探针要走 dist）：`pnpm --filter @okashi/indexer build`
- [ ] **V4 真实目录探针改造**：把 `outputs/probe-15-alist-network-drive-scan.mjs` 中
      自实现的 `relBaseKey` / `stripLangSuffix` **替换为 import `@okashi/indexer` 的
      `scanLibrary`**（videoDirs 只给该根），直接报告 `songs.length` / `subtitleFiles.length`。
  - 验收：配对成功 **≥ 11**（改动前 0）；无字幕视频 ≤ 35
- [ ] **V5 旧行为对拍**（项目惯例，必做）：把 S2 的判定临时改回「token ∈ 白名单」，
      重跑同一探针 → **必须变红**（配对 0 份）→ 再恢复修复版。证明该探针抓得住本 bug。
- [ ] **V6 音频零回归**：不传 `videoDirs` 跑 `scanLibrary`，结果与改动前逐一相等（既有测试覆盖）

## 文档

- [ ] **D1** `docs/adr/0027-media-model-generalization.md` §4：在首选规则处补一句
      末位语言后缀允许**语言码组合**（`scjp` = `sc`+`jp`），仍只剥一层；
      并记该组合在 rank 上按**向量**比较（`ja` > `scjp` > `tcjp` > `chs` > `cht` > 无后缀 > 其他）。
- [ ] **D2** `AGENTS.md`：在「改字幕解析/字幕配对」那条验证条款里补回归项 ——
      `scjp`/`tcjp` 复合后缀必须能与视频配对、`show.5` 不得被误剥。
- [ ] **D3** 新建 `change-log/0.32.3.md`（bug 修复 → **只提升修订号**；`package.json` 版本不动）：
      现象、根因（含 `scanner.ts` 行号）、被推翻的假设、修法、验证结论、
      「升级注意：需重建一次索引（无 schema 迁移）」。
- [ ] **D4** 交付纪律：commit 前做一次「失效陈述扫描」——
      `grep -rn "双后缀不在真实发布形态\|SUBTITLE_LANGUAGE_SUFFIXES" --include=*.ts --include=*.md`
      确认没有残留与新口径矛盾的陈述。

## 实机验收（需用户配合）

- [ ] **A1** 桌面端「保存并重建」（**不要**用 CLI 裸跑 `rebuild`，它不读 `data/settings.json`）
- [ ] **A2** 搜索命中 11 集视频中的任意一集；确认右栏字幕列表出现、单句试听可用
- [ ] **A3** 确认音频侧行为无变化

## 回滚点

| 点 | 动作 | 影响 |
| --- | --- | --- |
| R1 | `git checkout -- packages/indexer/src/scanner.ts` | 恢复旧配对口径；需重跑一次 rebuild 让视频条目回到不入库状态 |
| R2 | 无 schema 变化 → **不需要**数据库回滚 | — |

## start 前的跟进检查

- [ ] `prd.md` / `design.md` / `implement.md` 三件齐备，阻塞性开放问题为空
- [ ] `implement.jsonl` / `check.jsonl` 已填真实 spec/research 条目（seed 行已删）
- [ ] 用户已**显式批准**本轮规划摘要（规划批准 ≠ 实现批准，需在摘要之后单独确认）
