# 执行计划：播放队列右侧滑出面板（子任务 C）

前置：子任务 A、B 完成（新 token、播放栏队列图标与 `isQueuePanelOpen` 状态就位）。桌面端实例在 9222 运行。

## 顺序清单

- [x] 1. `App.vue` 队列自有化：`playbackQueue` computed → `ref<QueueEntry[]>`；提取 `buildQueueFromResults(results)`（含 songTitle 映射）；搜索结果落定时赋值替换；确认 `canPlayPrevious/canPlayNext/findQueueIndex` 不需改动。
- [x] 2. `App.vue` 移除动作：`removeQueueItem(index)`（当前项保护 + 索引校正 + splice）。
- [x] 3. 新建 `components/QueuePanel.vue`：外壳/头部/条目/空态/移除按钮，契约按 design.md。
- [x] 4. `App.vue` 挂载：Teleport + open 状态绑定 + `play/close/remove` 事件接线；跳转播放复用现有命中播放链路。
- [x] 5. 动画与样式：`--ok-motion-slow` + `--ok-ease` 位移过渡、关闭态 visibility 延迟、reduced-motion 直切、暗/亮模式。
- [x] 6. Esc 关闭（与 popover Esc 并存不冲突）；图标再点关闭。
- [x] 7. `pnpm --filter @okashi/desktop build`。
- [x] 8. 实机验证：搜索可愛い → 播放 → 开面板（滑入动画）→ 点击后段条目跳转 → 移除当前项前一条并验证上一首指向 → 新搜索替换队列 → Esc/图标关闭；截图留档。
- [x] 9. 回归：歌词联动、右键菜单、正在播放覆盖层与面板层级、倍速/音量（B 成果不受影响）。

## 验证命令

```bash
pnpm --filter @okashi/desktop build
grep -rn "playbackQueue" apps/desktop/src/renderer   # 核对引用点均已适配自有状态
```

## 审阅门

- 步骤 7 构建绿后进入实机验证；步骤 8 截图给用户确认滑入动画与条目信息密度。

## 回滚点

- 队列自有化（步骤 1-2）是行为变更核心，单独成一个提交；面板组件与接线为第二个提交。两段可分别 revert。
