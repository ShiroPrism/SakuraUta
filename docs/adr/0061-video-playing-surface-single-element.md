# ADR-0061: 视频播放表面单元素化、局部试听与真实比例舞台

- 状态：已接受（2026-11-14）
- 相关：ADR-0026（三路互斥与乐观游标）、ADR-0028（原生视频播放）、ADR-0031（输出设置共享）、ADR-0032（视频命中行的单句试听）、ADR-0056（顶层视图全量 KeepAlive）
- 关联变更：`change-log/0.70.0.md`

## 背景

三个用户可见问题，根因都在"视频画面由谁承载"：

1. **点视频命中行 = 直接变成全局播放。** `App.vue` 的 `selectSearchHit` 视频分支调 `useVideoPlayer.previewVideoLine`，而它和 `playVideoLine` 共用同一份全局状态：写 `currentVideoHit` / `videoCurrentTime`。于是底栏立刻切换成这条视频，命中行的"试听"与音频侧（影子播放、不碰全局）完全不同。
2. **舞台盒子固定高度 + 内部黑边。** `VideoPlaybackPanel.vue` 的舞台是 `h-[56%]`，`<video>` 用 `max-h-full max-w-full object-contain`。盒子比例与素材比例不一致时，盒子内部必然出现黑边（竖屏、超宽素材尤其明显），窗口尺寸变化也不会重新分配空间。
3. **开关全屏面板 = 视频重载。** 搜索页右栏与全屏面板各渲染一份 `<video>`，通过 `attachVideoElement` / `detachVideoElement` 交换 owner。`detachVideoElement` 会 `pause()` + `removeAttribute('src')` + `load()` + `videoCurrentTime = 0`；新宿主再重新赋源、等元数据、seek。表现就是打开/关闭面板时黑屏一会儿，偶尔恢复到 0 秒。
4. **两个宿主共存的安全阀是"让位"。** 面板打开时搜索页传 `canHost: false`，搜索页卸载 `<video>` 并显示「在此播放」占位。这解决了双解码，却把"元素被销毁"变成常态。

**实测事实**：`appendChild` 搬运一个正在播放的 `<video>` 不会重置 `currentTime`、`paused`、`readyState`，也不会触发 `emptied` / `loadstart` / `pause`（Playwright Chromium：`currentTime` 连续 5.693 → 6.496s，`paused` 不变）。所以"同一个元素换宿主"在浏览器里是安全的。

## 决策

### 1. 全应用只有一个 `<video>`，宿主只注册舞台插槽

- `useVideoPlayer` 模块创建并持有唯一元素；没有任何舞台时停在 **Dock**（`position:fixed` 离屏、**保持连接**，不用 `display:none`，播放不中断）。
- 呈现组件（`VideoPlaybackPanel.vue`）不再渲染 `<video>`，只把舞台容器注册给播放器：
  `registerVideoStage(element, priority) -> unregister`。
- 优先级：**全屏播放面板 = 2，搜索页右栏 = 1**；同优先级先注册者胜。注销后元素自动搬到下一个插槽，没有插槽就回 Dock。
- 换宿主只做 `appendChild`：不重建、不清源、不清 `currentTime`、不重新 `load()`。
- 搜索页在 KeepAlive 里：`onDeactivated` 注销插槽（元素不跟着进离屏缓存容器），`onActivated` 重新注册。
- 移除 `canHost` / `attachVideoElement` / `detachVideoElement` / 「在此播放」占位：宿主之间不再有"谁拥有元素"的竞争。

### 2. 局部试听与全局播放分成两份状态

- 全局播放：`currentVideoHit` / `isVideoPlaying` / `videoCurrentTime` / `videoDuration`（底栏、队列游标、全屏面板的「当前媒体」）。
- 局部试听：`previewSongId` / `previewCurrentTime` / `previewIsPlaying`；`previewVideoLine` **不写**任何全局字段。
- 开始试听 = **挂起**全局视频：暂停并记下 `{ hit, time, duration }`。底栏继续显示原来的全局媒体：若原来是视频，呈现为暂停在原位；原来是音频，音频身份保留（见下一条），同样显示为暂停。
- 互斥拆成两个回调：试听用 `silenceOtherPlayback`（暂停主 `<audio>` 与影子播放，**不清音频身份**）；全局起播才用 `stopOtherPlayback`（清音频侧 `currentPlayingHit`）。试听是搜索上下文里的旁听，不接管「当前媒体」。
- 结束试听：离开搜索页 / 打开全屏面板 / 选中音频命中 / 试听起播失败。收尾 = 恢复全局源、位置与时长，**保持暂停**，不自动续播（用户在底栏/队列显式起播才回到播放）。
- 试听进行中按底栏播放/拖进度 = 操作全局视频：先结束试听并恢复全局源，再续播/定位。
- 时段边界仍只属于试听请求（ADR-0032）：`seekPreview`（搜索页字幕行）解除；`pauseVideo` / `resumeVideo` 保留；`endPreview` / `stopVideo` / 全局起播解除。

### 3. 舞台按素材真实宽高比计算

- 宽高比来自 `loadedmetadata` 的 `videoWidth / videoHeight`，按 songId 缓存（`videoAspectRatioFor`）；未知按 16:9 兜底。
- `computeVideoStageBox`（`renderer/utils/videoStageBox.ts`，纯函数）：
  - 先让宽度吃满面板可用宽度，高度 = 宽度 / 比例；
  - 高度超过可用高度的 56% 时压到上限，宽度按比例反算（竖屏得到窄盒子）；
  - 盒子内部零留白，`object-contain` 只作为首帧/极端值的兜底。
- 面板用 `ResizeObserver` 实测根容器尺寸，窗口缩放 / 面板尺寸变化都重算；字幕列表吃剩余高度（至少 44%）。
- 56% 上限保留：它决定字幕区可见行数，不属于本次要推翻的"固定高度"。

### 4. 明确不做

- 不引入 `<Teleport>` 搬 `<video>`：Teleport 搬的是 VNode，卸载/挂载仍会重建元素。
- 不保留双元素 + `canHost`：两条源在同一切换点必然重载，黑屏无法消除。
- 不让试听写全局身份再"结束时恢复"：试听期间底栏标题、进度与队列游标都会指向错误的媒体，且失败回滚更难判定。
- 不对舞台做固定高度、也不按原始像素尺寸渲染（前者留黑边，后者溢出）。

## 后果

### 正面

- 开关全屏面板不再黑屏、不重载、不丢时间轴；搜索页与面板共用同一份解码上下文。
- 点视频命中行与点音频命中行的语义一致：只播这一句、播完自停、不抢「当前媒体」。
- 舞台内部不再有黑边；竖屏/超宽素材把多余空间还给字幕列表。
- 输出设置随元素常驻；`loadedmetadata` 后仍重新断言（元素还在，但这仍是最便宜的兜底）。
- 搜索页右栏的占位与「在此播放」死 UI 一并删除。

### 负面 / 需要接受

- 一个离屏常驻的 `<video>` 元素会保留解码资源（即使暂停）；换取的是"再次显示不重载"。本次不做自动清源。
- 试听与全局视频是**不同源**时，两者切换仍有一次源重载（不可避免）；同源切换（最常见：当前播放的视频就在搜索结果里）零重载。
- 试听失败后错误提示保留到下一次起播；恢复全局源不会清掉它。
- 搜索页被 KeepAlive 缓存时舞台 DOM 不渲染，但元素已由 `onDeactivated` 搬到 Dock/面板，播放不依赖隐藏 DOM。
- 优先级是静态约定（1/2）：新增第三个舞台时必须显式分配，不能靠注册顺序。

### 未受影响

- 音频主路与影子播放、播放队列/游标、字幕结束时间与句尾边界、分词同步、错误与解码降级提示、媒体字节接口。
- 视频条目的展示身份（标题无歌手）与 `/api/lyrics-metadata` 的字幕分支形状。

## 备选方案与为何否决

| 备选 | 否决理由 |
| --- | --- |
| 用 `<Teleport>` 在两个宿主之间搬 `<video>` | Teleport 只搬 VNode，换目标仍会卸载重建，黑屏照旧 |
| 保留双元素，用 `canHost` 让位 | 交换时必须清源并重新载入，无法保留 `currentTime` 与解码缓冲 |
| 元素不常驻，切宿主时保存/恢复 `currentTime` | 仍要重新加载与等待元数据；"丢失时间轴"只是从偶发变成每次 |
| 试听写 `currentVideoHit`，结束时恢复 | 底栏/队列在试听期间指向错误媒体；与音频侧"试听不碰全局"不对称 |
| 试听交给影子 `<audio>` | 影子播不了画面；视频必须有 `<video>` |
| 舞台继续固定 56% + `object-contain` | 盒子内部黑边正是本次要修的现象 |
| 舞台按素材原始像素尺寸渲染 | 素材大于窗口时溢出，小于窗口时留下大片空白 |
| 把 56% 上限也去掉（高度吃满面板） | 字幕列表会被压到不可用；56% 是字幕可见行数的既有契约 |

## 已知债 / 待办

- Dock 中的元素不自动清源：长时间不播会保留最后一次的解码资源。若将来出现内存压力再评估"空闲 N 分钟后清源"。
- 宽高比按 songId 缓存，同 songId 文件被替换时依赖下一次 `loadedmetadata` 覆盖；没有文件监听。
- 试听会话不跨搜索上下文存活（这是设计），因此"打开面板后回到搜索页"不会自动恢复试听。
- 新增舞台（例如将来画中画）必须显式分配优先级，并复核"谁在前台"。
