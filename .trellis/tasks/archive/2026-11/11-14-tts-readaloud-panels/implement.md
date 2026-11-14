# 执行计划 — TTS 朗读接入元信息面板与分词调试页

## 前置阅读

- `.trellis/spec/frontend/index.md`、`component-guidelines.md`、`quality-guidelines.md`、`ui-component-contract.md`
- `.agents/skills/project-verify/` 的 TTS / UI 相关参考
- ADR-0037 决策 7；`CONTEXT.md`「朗读」「朗读队列」

## 步骤

1. **共享上限常量**
   - [ ] `src/shared/types/tts.ts` 导出 `TTS_MAX_SPEAK_TEXT_LENGTH = 500`
   - [ ] `src/main/handlers/ttsHandlers.ts` 改为引用（删除本地常量，行为不变）

2. **`useTtsPlayer` 队列能力**
   - [ ] 新增 `activeLineKey` / `isQueueActive` / `activeQueueKey` / `queueDone` / `queueTotal`
   - [ ] `speakLines(lines, kind, queueKey)`：切块、逐段顺序播放、下一段预取（单槽 + AbortController + 世代号）
   - [ ] `stopQueue()`；`speak()` 先清队列；`stop/stopKey/abandon/clearCurrent` 同时清队列与预取槽
   - [ ] 队列结束 / 最后一段失败 → `endInterlude`；中途失败 → 清队列 + `endInterlude`

3. **`LyricsMetadataPanel.vue`**
   - [ ] 行内朗读按钮（`Volume2` / `LoaderCircle` / `Square`，分隔线分组，离线禁用）
   - [ ] 朗读活动行高亮 + 「朗读中」文字标记 + `data-read-entry` + 跟随滚动（手动滚动后停止）
   - [ ] 多选工具栏「朗读所选 / 停止朗读」（时间轴顺序，空行跳过，queueKey 含 songId）
   - [ ] `onMounted` 刷新引擎态；`onUnmounted` 收尾；`isActive=false` → `abandon`

4. **`TokenLineFlow.vue` + `TokenizerView.vue`**
   - [ ] 行尾朗读按钮 + `readState` / `isReadActive` props + `speak` 事件
   - [ ] 工具行「朗读全文 / 停止朗读（n/N）」，空结果 / 无朗读行 / 离线禁用
   - [ ] 当前朗读行高亮 + 「朗读中」+ 跟随滚动（手动滚动后停止）
   - [ ] `onMounted/onActivated` 刷新引擎态；`onDeactivated` → 持有则 `abandon`

5. **收尾**
   - [ ] `change-log/` 新增小版本条目；root 与 `apps/desktop/package.json` 升 minor
   - [ ] 更新 `task.json` 的 `relatedFiles`

## 验证

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

人工回归（需 TTS 引擎在线；离线时只验置灰与 tooltip）：

- 元信息：单行朗读 / 再点停止 / 多选朗读所选 / 行高亮与跟随 / 手动滚动后不抢滚动 / 原曲播放行为不变
- 分词页：单行朗读 / 全文播放进度 / 空行跳过 / 队列中点单行切换 / 停止后再点从头开始
- 引擎离线：两处按钮置灰 + tooltip
- 切页 / 切歌 / 关面板：朗读停止且不恢复原曲

## 回滚点

- 步骤 2 完成后即可独立回滚步骤 3/4（队列 API 向后兼容）。
- 无 schema / 索引 / 数据迁移。
