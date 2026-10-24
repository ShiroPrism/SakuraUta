# 实施计划：修复搜索误命中译文行

## 前置

- [ ] 复核 `prd.md`、`design.md` 与 `research/search-translation-root-cause.md`。
- [ ] 确认工作区干净；除本任务目录外无未提交改动。
- [ ] 运行一次基线：`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、
  `pnpm check:search-recall`、`pnpm check:subtitle-pairing`。
- [ ] 记录当前 `git status`。

## 步骤 1：core 角色判定

- [ ] 在 `packages/core/src/lyric-text.ts` 新增 `classifyTimedLyricLines` 与类型；
  `packages/core/src/index.ts` 导出。
- [ ] 规则严格复用现有展示口径：同时间戳、含假名首选、无假名组首条为正文。
- [ ] 新增 `packages/core/tests/lyric-text.test.ts` 或同级新测试文件，覆盖：
  双语 LRC、全无假名、含假名多行、空组、乱序、纯汉字日文正文。
- [ ] 运行 `pnpm --filter @okashi/core test`。

## 步骤 2：indexer 阶段一与 enrich

- [ ] `buildRecordsFromTokens` 先按 song + time 分组，调用 core 判定；
  仍为所有行写哨兵 record，只为正文写 token records。
- [ ] 保留 `duplicateTimestampLineCount` 诊断，但不再用它决定 token 归属。
- [ ] `enrichTokens` 读取 `id, song_id, timestamp, original_text`，按 id 恢复组内顺序；
  只对正文 lyric_id 处理缓存/分词/写入；译文 lyric_id 显式删 token。
- [ ] 确认共享 `original_text` 的正文/译文行按 lyric_id 分开处理。
- [ ] 添加 indexer 测试：
  - 双语 LRC 阶段一；
  - enrich 后译文零 token；
  - 旧译文 token 被清理、正文 token 保留；
  - 纯汉字日文正文不被误删；
  - 视频字幕译文轨行为不回归。

## 步骤 3：历史数据收敛

- [ ] 新增私有清理函数（建议 `pruneTranslationTokens(db)`）：
  按 song + timestamp 分组，使用 core 判定，分批 `DELETE FROM lyric_tokens`。
- [ ] 在 `index()` 的 changedSongs 处理完成后、返回 summary 前调用；单事务/短事务，
  幂等，只删 token。
- [ ] 清理只使用当前写连接；不得在 `searchAny`、`fileResolver` 或 renderer 读路径做写操作。
- [ ] `rebuild` 与远程投影：优先复用同一函数作为防御式收尾；若成本不可接受，至少测试
  阶段一已保证零译文 token。
- [ ] 添加增量索引历史清理测试：mtime 不变仍清理；重复执行不报错。
- [ ] 添加工件断言：清理前后 `song_lyrics` 行数不变，只有译文 `lyric_id` 的 token 消失。
- [ ] 运行 `pnpm --filter @okashi/indexer test`。

## 步骤 4：查询窄候选优先

- [ ] 阅读当前 `executeSearch` 与 `shouldPreferWholeWordSearch` 的既有早退契约。
- [ ] 在 `buildSearchCandidates` 返回 `narrowCandidates`：只去掉**单字 token 派生**的候选
  （按 `[...token.base].length === 1` 判定，不按候选字符串长度），保留 wordLayer、
  双字以上 base、reading / kana / 汉字变体，插入序不变。
- [ ] 在 `executeSearch` 对“无空白 + 长度 > 1 + 主路径 1 个 content token”的输入先查
  `narrowCandidates`；有命中返回，无命中再查完整候选。既有全动词早退路径不变。
- [ ] 若 CLI 需要同步，把判定抽成共享纯函数或 builder 返回字段；禁止在 CLI 复制逻辑。
- [ ] 添加 `searchEngine` 测试或现有可执行的纯函数测试：
  - `潜在的` 的窄候选不含 `的`，且命中不包含只含 `的` 的行；
  - 窄候选无命中时回退完整候选；
  - 单字查询行为不变。
  - 单字跨形查询 `爱/风/梦/铁` 仍保留 wordLayer 与汉字变体，不因窄候选变空。
  - `夢の中` / `食べて寝る` 不走窄候选；`押し寄せる` 的读音/形态候选仍保留。
- [ ] 用真实库副本验证 `潜在的` 不再出现 `的` 的 2,125 行；`的` 仍可命中正文。

## 步骤 5：golden 与文档

- [ ] 运行 `pnpm check:search-recall`。若仅新增字段，golden 不得变化；
  若候选数组有意变化，单独 commit 更新 golden 并在 change-log 记录。
- [ ] 更新 `docs/adr/0029-subtitle-ingestion-policy.md` 与
  `docs/adr/0033-per-token-romaji-and-subtitle-translation-display.md` 的注记：
  明确“LRC 译文行继续入库供展示，但零 token”。
- [ ] 更新 `change-log/0.55.2.md`（或当前下一修订号），记录用户可见变化、
  实现边界、验证结果。
- [ ] 若修改 `packages/search/README.md` 或根 `AGENTS.md` 相关描述，保持只引用单一事实源。

## 步骤 6：全量验证

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm check:architecture`
- [ ] `pnpm check:search-recall`
- [ ] `pnpm check:subtitle-pairing`
- [ ] `pnpm --filter @okashi/desktop build`
- [ ] 真实库/夹具 CLI 冒烟：
  - `pnpm dev:cli -- search 潜在的`
  - `pnpm dev:cli -- search 的`
- [ ] 若改桌面端 main：重启 dev 应用，验证启动、搜索、点击播放、歌词联动。
- [ ] 提醒用户执行一次增量索引/重建，使历史译文 token 收敛。

## 步骤 7：审查与提交

- [ ] `git diff --check`。
- [ ] 复核 docs 与代码中的“译文恰好入库”旧说法已更正。
- [ ] 按以下顺序提交（如有需要）：
  1. core 判定 + 测试；
  2. indexer 写入/清理 + 测试；
  3. 查询窄候选 + 测试；
  4. golden（仅有意变化，独立 commit）；
  5. docs/change-log。
- [ ] 记录任务完成状态与变更摘要。

## 回滚点

- 步骤 1–3 可单独回滚，不影响查询；
- 步骤 4 独立于索引修复；
- 历史清理函数可临时停用，不回滚 schema（本任务无 schema 变更）。
