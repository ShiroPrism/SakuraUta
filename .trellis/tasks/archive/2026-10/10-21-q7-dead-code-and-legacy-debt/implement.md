# Q7 执行计划

## 顺序

1. [ ] 建分支 `codex/q7-dead-code-and-legacy-debt`（若当前仍为 `main`）。
2. [ ] 删除 `apps/desktop/src/renderer/components/ui/dropdown-menu/**`。
3. [ ] 删除 `types/ui.ts` 的两个接口 / 两个 key 与不再使用的 import；删除 `App.vue` 的 import 与两段 `provide`。
4. [ ] 给 `useWordDetailPopup` 补 `requestSeq` 世代守卫；把 `useWordStats` 的弹窗状态与取数迁移到共享 popup，保持公开字段名不变。
5. [ ] 给 `useLyricsMetadata` 加版本化缓存、`onCorpusChanged` 清空与 `primarySongId` 自动重取；旧版本在途响应丢弃。
6. [ ] 新增 `main/services/lineTokenLookup.ts`，把 `handleLineTokens` 的时间定位改为“精确优先 + 最近行兜底”；视频译文查询改用 `lineTime`。
7. [ ] 新增 / 扩展测试：
   - `apps/desktop/tests/word-stats-popup.test.mjs`
   - `apps/desktop/tests/line-token-lookup.test.mjs`
   - `apps/desktop/tests/corpus-revision.test.mts` 场景 10/11
8. [ ] 更新文档：ADR-0019 / 0022 / 0023、`docs/glossary.md`、`.trellis/spec/frontend/{index,state-management}.md`。
9. [ ] 新增 `change-log/0.52.1.md`；root / desktop 版本与 `tests/check-packaged-desktop.mjs` 期望版本改为 `0.52.1`。

## 验证命令

```bash
pnpm lint
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:corpus-revision
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

静态复核：

```bash
rg -n "AudioPlayerStateKey|AudioPlayerActionsKey|AudioPlayerState|AudioPlayerActions" apps/desktop/src
rg -n "components/ui/dropdown-menu|ui/dropdown-menu" apps/desktop/src apps/desktop/tests
```

两者都应为零命中（第一条允许出现在文档/ADR 的历史说明中，但不得出现在源码）。

## 实机验证

1. `pnpm dev:desktop`，打开「歌词统计」。
2. 点一个单词 → 弹窗显示释义；快速点第二个单词 → 最终显示第二个词；关闭弹窗 → 无迟到内容重新出现。
3. 打开全屏播放面板 → 歌词元信息页签 → 在非整秒时间点触发行分词（或点元信息行播放），确认 `/api/line-tokens` 返回 200，不再出现 404；日文行与译文行仍配对。
4. 换库 / 重建后回到歌词元信息面板，确认元信息重新加载而非停留旧库内容。
5. 控制台无新增 error。

## 审查门

- 改动只涉及 Q7 五项；不碰 `landing`、schema、安全基线、音量默认值。
- 不新增依赖、端点、schema 或第二份实现。
- 删除 `ui/dropdown-menu` 前再次全仓搜索 import；删除 provide 前再次全仓搜索 `inject(`。
- `useSongLyrics` 的版本债明确留在 residual，不在本任务顺手改。
