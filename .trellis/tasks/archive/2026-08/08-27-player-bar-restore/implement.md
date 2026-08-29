# 执行计划：底部播放栏控件补全（子任务 B）

前置：子任务 A 已完成并通过验收（新 token 生效）。桌面端实例在 9222 运行。

## 顺序清单

- [ ] 1. `git show 34ea8b9 -- apps/desktop/src/renderer/components/PlayerControls.vue` 提取旧倍速/音量实现作为恢复参照（只读）。
- [ ] 2. `PlayerControls.vue` 脚本：恢复 popover 状态、外部点击 + Esc 监听（一次 Esc 关闭全部 popover）、滚轮处理与监听挂载/卸载。
- [ ] 3. `PlayerControls.vue` 模板：按钮行加入倍速（左端）与音量（右端）按钮 + 上弹 Popover；删除 `__floating-time` 及其样式。
- [ ] 4. 样式翻新：播放键去渐变/发光改 `--ok-cta`；进度填充改 `--ok-accent-text`；popover/滑杆/按钮全部新 token；过渡 `--ok-motion-base`。
- [ ] 5. `BottomPlayerBar.vue`：右侧占位换 `ListMusic` 队列按钮；新增 `isQueuePanelOpen` prop + `toggle-queue-panel` emit；激活态样式。
- [ ] 6. `App.vue`：`isQueuePanelOpen` ref + toggle 处理 + 向 BottomPlayerBar 透传。
- [ ] 7. `pnpm --filter @okashi/desktop build`。
- [ ] 8. 实机验证（截图 + browser_evaluate）：倍速 0.5/2.0 边界与滚轮、音量 0/1 边界与滚轮与图标三态、popover 开关行为、无游离 0:00、播放键无渐变、队列图标点击发事件。
- [ ] 9. 回归：播放/暂停、上下首、进度拖拽、搜索命中播放、歌词联动。

## 验证命令

```bash
pnpm --filter @okashi/desktop build
grep -n "floating-time" apps/desktop/src/renderer/components/PlayerControls.vue   # 应为空
grep -rn "colorCure\|#4060ef\|#ed2d7a\|#a74eff" apps/desktop/src/renderer/components/PlayerControls.vue apps/desktop/src/renderer/components/navigation/BottomPlayerBar.vue   # 应为空
```

## 审阅门

- 步骤 7 构建绿后进入实机验证；步骤 8 的截图在会话中给用户确认播放栏观感。

## 回滚点

- 步骤 2-6 在同一提交内，整体 revert 可回退；旧实现参照随时可从 34ea8b9 重新提取。
