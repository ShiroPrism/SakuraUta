# 移除播放队列抽屉（队列只读 + 底栏入口改导航）

## Goal

把播放队列收敛为单一呈现面：全屏播放面板左栏的「播放队列」。删除底栏抽屉及其独有的单条移除能力，播放队列改为只读；底栏 40px 队列按钮保留原样式，行为改为「打开全屏面板并落在播放队列页签」。右侧不新增任何功能或信息。

设计结论（2026-11-14 与用户逐项确认）：

- 抽屉与左栏同源（同一 `usePlaybackQueue` owner），内容重复；左栏还多出 Anki、歌级 ▶、当前项定位等能力。
- 抽屉 `z-30` 低于全屏面板 `z-40`，面板打开时被整个覆盖；其唯一有效场景是「不在全屏面板时」，而这正是 ADR-0024 当年否决删除它的理由。
- 抽屉唯一独占能力是移除单条命中；用户确认放弃，队列改为只读。
- 右侧不补功能；保留现有 40×40 图标按钮，仅改行为。

## Requirements

### R1 删除抽屉

- 删除 `QueuePanel` 组件、BEM 样式、开关状态与 App 绑定；不再存在任何抽屉入口、关闭路径或抽屉 DOM。
- 全屏面板左栏「播放队列」保持现有行为：hits 分组复用 `SongHitsCard`、Anki 入口、歌级 ▶、tracks 四列表格、定位当前项、滚动记忆、分页「显示更多」。

### R2 队列只读

- 删除命中队列的单条移除 UI 与模型能力（`removeQueueItem` 及移除时的游标修正逻辑）；命中队列与曲目队列均只读。
- 删除对应测试；`CONTEXT.md` 的「命中队列可移除」改为只读口径。

### R3 底栏队列按钮改导航

- 保留 40×40 图标按钮的现有样式（ghost / hover / active token、`aria-label="播放队列"`）；不移除、不改变尺寸与视觉语言。
- 点击行为：
  - 全屏面板关闭 → 打开面板，左栏 = 播放队列；
  - 面板已打开、左栏 ≠ 播放队列 → 切到播放队列；
  - 面板已打开、左栏 = 播放队列 → 无动作。
- 不改变封面按钮的默认落点：有歌在播时仍落在「分词」（ADR-0024 D7）。
- 高亮态 = 面板打开且左栏 = 播放队列；移除 `aria-pressed`（不再是 toggle）。
- 队列为空时按钮仍可用，打开现有队列空态。

### R4 右侧不新增内容

- 底栏右侧只保留上述按钮；不新增来源/条数、Anki、TTS、播放模式等信息或控件。
- 现有播放控件（倍速、进度、上一首/播放/下一首、音量）样式与布局不变。

### R5 文档与测试同步

- `docs/adr/0024-…` 增加修订注记：记录 z 序事实（抽屉在全屏面板下被覆盖）与「否决项翻案」（删除抽屉；底栏入口保留为导航，不再提供列表预览）；注明 ADR-0049 §6 的底栏 `QueuePanel` 条款随之失效。
- 同步 `CONTEXT.md`：全局浮层清单去掉「队列面板」；「播放队列」词条改为单一呈现面、只读、来源只由左栏显示。
- 同步 `.trellis/spec/frontend/index.md` Domain Terms（两个呈现面 → 一个 + 底栏入口）、`DESIGN.md`（Queue Toggle 语义、底部队列面板条款）、`.agents/skills/project-verify/references/desktop-playback.md`（两个呈现面回归项）。
- 更新 `apps/desktop/src/renderer/router.ts` 注释中已不存在的 `QueuePanel` 引用。
- 新增 `change-log/` 条目（行为变更按仓库规则升次版本）。
- 历史 ADR / change-log / 归档任务不改写。
- 结构性测试更新：删除对 `QueuePanel.vue` 的读取与断言、删除移除行为测试；保留并补齐左栏队列断言。

## Non-goals

- 不新增右侧功能（Anki 待复习、TTS、播放模式、队列来源 chip 等）。
- 不把单条移除迁移到左栏。
- 不改队列模型（hits/tracks、分页、来源、游标、播放互斥）。
- 不重构播放条布局或现有控件样式。
- 不新增全屏/沉浸歌词等能力。

## Acceptance Criteria

- [ ] 全仓无 `QueuePanel` 组件、渲染、状态、导入与样式；搜索 `QueuePanel` 只命中历史文档、ADR 修订注记与归档。
- [ ] 全仓无 `removeQueueItem` 与队列移除 UI；命中与曲目队列均不可编辑。
- [ ] 底栏按钮三种点击状态符合 R3；面板已打开且左栏 = 队列时点击无变化；高亮态正确；无 `aria-pressed`。
- [ ] 封面点击仍按 ADR-0024 D7 落在「分词」（有歌在播）。
- [ ] 右侧无新增 DOM/文案/控件；40px 按钮样式与位置不变。
- [ ] 队列为空时按钮打开队列页签并显示现有空态。
- [ ] 文档同步完成；历史文档未被改写；新 change-log 条目存在。
- [ ] 验证通过：`pnpm typecheck && pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`。
- [ ] 桌面端手动回归：启动 → 搜索 → 入队播放 → 打开面板 → 队列按钮切队列/无动作 → 关闭面板 → 队列按钮直接开在队列页签；控制台无 error / Vue warning。
- [ ] 按 `.agents/skills/project-verify/references/desktop-playback.md` 回归队列点击、分页、滚动记忆、当前项高亮（左栏唯一呈现面）。

## 范围参考（实现时定位用）

- 抽屉：`apps/desktop/src/renderer/components/QueuePanel.vue`
- 底栏：`apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue`
- 面板状态：`apps/desktop/src/renderer/composables/usePlaybackPanels.ts`
- 组合根：`apps/desktop/src/renderer/App.vue`
- 队列模型：`apps/desktop/src/renderer/composables/usePlaybackQueue.ts`
- 测试：`apps/desktop/tests/song-list-play-payload.test.mjs`、`hit-queue-paging.test.mjs`、`playback-queue-modes.test.mjs`
- 文档：`docs/adr/0024-playing-queue-in-now-playing-panel.md`、`CONTEXT.md`、`.trellis/spec/frontend/index.md`、`DESIGN.md`、`.agents/skills/project-verify/references/desktop-playback.md`、`apps/desktop/src/renderer/router.ts`

## 已定决策（2026-11-14）

- 右侧不补功能，保留图标按钮（用户决定）。
- 放弃单条移除，队列只读。
- 文档口径：ADR-0024 修订注记 + change-log，不新开 ADR。
- 面板已在队列页签时点击按钮无动作。

## Notes

- 轻量任务：PRD-only，不写 `design.md` / `implement.md`。
- Main 分支直开发；收尾归档按项目已知 quirks 处理（`--skip-branch-validation`）。
- 版本号与 change-log 文件名在收尾时按仓库规则确定。
