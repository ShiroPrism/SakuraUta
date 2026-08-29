# 移除 NowPlayingOverlay 顶部标题并接入 CustomTitleBar

## Goal

删除 NowPlayingOverlay 的 38px 顶部 header，并把「正在播放」标题下沉到 CustomTitleBar 中部文案。

## Requirements

- NowPlayingOverlay 仅删除视觉 header（含按钮 + 文本 + 边框）。`emit('close')` 由用户通过其他位置触发（仍允许 ESC 或后续 Backdrop 点击关闭，先保持不动）。
- NowPlayingOverlay 占满 `top-[38px]` 到屏幕底部。
- App.vue 的 `pageTitle` 计算属性：`isNowPlayingOpen === true` 时返回「正在播放」；否则沿用 `PAGE_TITLES` 现有逻辑。
- CustomTitleBar 不需要任何 prop 扩展即可工作：现有 `pageTitle` prop 接收字符串。
- 关闭覆盖层后标题栏中部立刻恢复原 pageTitle。
- 在浏览器开发模式（`pnpm --filter @okashi/desktop dev:browser`）和 Electron dev 模式（`pnpm --filter @okashi/desktop dev`）下均工作。

## Acceptance Criteria

- [ ] NowPlayingOverlay.vue 中 `<div class="flex h-[38px]...">` header 块不存在。
- [ ] NowPlayingOverlay.vue 不再导入 `ChevronDown`（如未在其他地方使用）。
- [ ] 覆盖层从标题栏下沿直接铺到底部，无 `border-b` 占位。
- [ ] 关闭覆盖层：中部显示当前 view 的中文名称。
- [ ] 打开覆盖层：中部显示「正在播放」。
- [ ] `pnpm --filter @okashi/desktop build` 通过。
- [ ] playwright-electron MCP 在 `http://127.0.0.1:9222` 端到端验证：标题切换正确，无偶发空白。
