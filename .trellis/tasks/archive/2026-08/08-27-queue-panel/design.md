# 技术设计：播放队列右侧滑出面板（子任务 C）

## 边界

- 新增 `components/QueuePanel.vue`；改 `App.vue`（队列状态自有化 + 面板挂载）。
- 消费 B 的成果：`BottomPlayerBar` 的队列图标、`toggle-queue-panel` 事件、`isQueuePanelOpen` 状态。若 B 因故未先行，则本任务自行在 App.vue 建立该状态并透传（兜底，不改变契约）。
- 不改 `useAudioPlayer` 的索引语义（`currentQueueIndex` 仍为队列内下标）。

## 数据设计

现状：`App.vue` L615-617 `playbackQueue = computed(() => results.flatMap(song => song.hits.map(...)))`，条目为 `SearchHitItem { songId, time, rawText?, tokens }`。

改为自有状态：

```
playbackQueue = ref<QueueEntry[]>([])
QueueEntry = SearchHitItem & { songTitle: string }
```

- 构建：搜索成功产出结果时（原 computed 的触发点），用同一展平逻辑 + 歌曲标题映射一次性赋值（提取为 `buildQueueFromResults(results)` 纯函数）。
- 消费方（`canPlayPrevious/canPlayNext/findQueueIndex`、播放链路）类型兼容，无需改动匹配逻辑（`songId + time`）。
- 新搜索 = 整体替换队列；面板开着时内容同步刷新。

## 组件契约（QueuePanel）

Props：

- `open: boolean`
- `queue: QueueEntry[]`
- `currentIndex: number`
- `playing: boolean`（当前是否有在播项，用于高亮判定）

Emits：

- `close`
- `play(index)` —— 跳转播放该条目
- `remove(index)` —— 移除条目

结构：

- 外壳：`<aside role="region" aria-label="播放队列">`，Teleport 到 body。
- 头部：标题「播放队列」+ 条数徽标 + 关闭按钮（X）。
- 列表：条目为 button；内容 = 命中歌词文本（`rawText`，空回退 `songTitle`）、歌曲标题（caption）、命中时间 `mm:ss`；当前项高亮（`--ok-accent-wash` 底 + `--ok-accent-text` 文本 + 左侧小圆点或 `Volume2` 图标作为非颜色标识，满足「颜色不单独承担语义」）。
- 移除：条目右侧 X 图标按钮（事件阻止冒泡）；`index === currentIndex && playing` 的条目不渲染移除按钮。
- 空态：队列空时显示说明文案 + `ListMusic` 图标。

## 布局与动效

- 定位：`position: fixed; right: 0; top: <标题栏高度>; bottom: 84px;`（标题栏高度取自 CustomTitleBar 现值，实现时读取）；宽 360px。
- 层级：低于 NowPlayingOverlay，高于主内容；与 BottomPlayerBar 无遮挡冲突（底边对齐播放栏顶边）。
- 动画：常挂载，`transform: translateX(100%) ↔ 0`，`transition: transform var(--ok-motion-slow) var(--ok-ease)`；关闭态在过渡结束后 `visibility: hidden`（用 `visibility 0s var(--ok-motion-slow)` 延迟技巧），并 `aria-hidden`。
- `prefers-reduced-motion`：直切无位移。

## 关闭与键盘

- 关闭途径：图标再点（App 侧 toggle）、面板头部 X、Esc。
- Esc：window 级 keydown 监听，仅 `open` 时生效；与 B 的 popover Esc 不做层级裁决——一次 Esc 同时关闭 popover 与面板（行为可预期、实现无耦合）。
- 点击面板外不关闭（伴随式面板）。

## 移除的索引校正

`removeQueueItem(index)`（App.vue）：

1. `index === currentQueueIndex` → 忽略（入口已隐藏，双保险）。
2. `index < currentQueueIndex` → `currentQueueIndex--`。
3. `splice(index, 1)`。
4. 若队列被删空：停止相关可用性状态（上一首/下一首自然禁用），不清除当前已加载音频。

## 验证要点

- 面板开关动画 320ms、无跳帧（截图时序验证：打开中/全开两张）。
- 点击条目跳转 + 歌词联动；高亮跟随。
- 移除语义（上方移除后上一首/下一首指向正确，可用 browser_evaluate 断言 `currentQueueIndex` 与 audio src）。
- 暗/亮模式；覆盖层层级。
