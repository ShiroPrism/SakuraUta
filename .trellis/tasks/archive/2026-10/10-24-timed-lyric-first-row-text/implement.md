# 实施计划：同一时间戳首行固定正文

## 前置

- [ ] 复核 PRD / design。
- [ ] 基线：`pnpm --filter @okashi/core test`、`pnpm --filter @okashi/indexer test`、
  `pnpm check:renderer`。

## 步骤 1：core 口径

- [ ] 修改 `classifyTimedLyricLines`：每组第 1 条正文、其余译文；删除假名分支。
- [ ] 更新 core 测试：含假名译文、无假名组、单行、多行、毫秒键。
- [ ] `pnpm --filter @okashi/core test && pnpm --filter @okashi/core build`。

## 步骤 2：展示层同源

- [ ] `fileResolver.buildLyricsEntries` 改为 `group[0]` 正文、`group[1]` 译文。
- [ ] `lyricLines.buildDisplayLyricLines` 同步。
- [ ] 确认字幕 `timedCandidates` 同组正文排在译文前；若不满足，只调整候选排序并加测试。
- [ ] 更新/新增 desktop 纯函数测试。

## 步骤 3：索引与历史收敛

- [ ] 确认 `classifyStoredLyricRows` / `buildRecordsFromTokens` 自动消费新 core 规则。
- [ ] 更新 `translation-token-policy.test.ts`：目标中文行零 token；第 1 条正文 token 保留。
- [ ] 检查 `enrichTokens` 与 `pruneTranslationTokens` 的清除集合。
- [ ] 运行 `pnpm --filter @okashi/indexer test`。

## 步骤 4：真实库副本验证

- [ ] 复制 `data/okashi.sqlite` 到临时文件。
- [ ] 对副本执行 `enrichTokens` 或 `index()` 收敛。
- [ ] 断言 45.482 中文行 token 13 → 0，日文行 10 保留；`song_lyrics` 行数不变。
- [ ] 删除临时副本。

## 步骤 5：文档

- [ ] ADR-0029 / ADR-0033 增加 2026-10-24 修订注记，替换“含假名挑正文”口径。
- [ ] `.trellis/spec/frontend/index.md` 的译文规则同步。
- [ ] 新增 `change-log/0.55.4.md`，版本号提升到 0.55.4。

## 步骤 6：全量验证

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm check:architecture`
- [ ] `pnpm check:subtitle-pairing`
- [ ] `pnpm check:renderer`
- [ ] `pnpm --filter @okashi/desktop build`
- [ ] 实机：搜索目标歌单歌词 → 中文译文不再命中；正文命中正常；字幕展示不回归。

## 回滚点

- core 规则与展示层分开提交；
- 索引器不改 schema，可独立回滚；
- 历史清理沿用现有函数，无迁移。
