# Design — 移除 NowPlayingOverlay 顶部标题并接入 CustomTitleBar

## 背景

NowPlayingOverlay.vue 中顶部 header（38px 高）当前包含：
- 关闭按钮（ChevronDown）
- 中部「正在播放」文本
- 占位的 `h-7 w-7` 空白 `div` 让 flex 居中

该 header 占据一个头条的高度，与 CustomTitleBar（38px 高）形成视觉重复。需要删除整个 header，并将「正在播放」标题下沉到 CustomTitleBar 的中部 drag 区域。

## 设计决策

### 1. 标题文案来源

不在 CustomTitleBar 内引入新 prop 或新状态。复用现有 `pageTitle` prop，由 App.vue 的 `computed` 决定文本：

```ts
const pageTitle = computed(() => {
  if (isNowPlayingOpen.value) {
    return '正在播放';
  }
  if (currentView.value === 'playlist-detail') {
    return currentPlaylist.value?.name ?? '播放列表';
  }
  if (currentView.value === 'gojuuon-words') {
    return `${gojuuonKana.value} 开头的单词`;
  }
  return PAGE_TITLES[currentView.value] ?? 'Okashi';
});
```

理由：
- App.vue 已经管理 `isNowPlayingOpen` 状态。
- CustomTitleBar 仅渲染 `pageTitle` 文本。
- 进入 / 离开覆盖层时，App.vue 自动响应，让中部文案随状态同步。

### 2. 关闭按钮的去向

不删除现有 `emit('close')` 行为，只删头部 DOM 与 ChevronDown 组件导入。后续关闭路径：
- 用户再次点击 BottomPlayerBar 专辑封面（已具备，依赖覆盖层关闭逻辑）—— 由 Task 2 的可点击行为触发。
- ESC 关闭：当前未实现，可在后续 Task 中补。
- 覆盖层外的 Backdrop 点击：当前 `top-[38px] bottom-0` 区域被 NowPlayingOverlay 占满，没有 Backdrop；保留为后续。

短期只在 header 中删除；`emit('close')` 仍然存活，等待后续开启 Backdrop。

### 3. NowPlayingOverlay DOM 调整

删除 `<!-- Overlay header -->` 整块 div。网格主区 `grid grid-cols-2 ...` 的 `flex-1` 行为已可正确撑满剩余高度。无需改 CSS。

## 兼容性

- 不改 main / preload / IPC。
- 不改 `useNowPlaying` 之类的 composable（当前覆盖层由 App.vue 直接控制）。
- 不改 playwright 测试相关的 selectors（无新增测试）。

## Rollback

只需：
1. 还原 NowPlayingOverlay.vue header 块。
2. 还原 App.vue `pageTitle` 计算属性。

两个独立 commit，可分开回滚。
