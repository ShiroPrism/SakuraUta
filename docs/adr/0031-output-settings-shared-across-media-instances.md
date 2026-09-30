# ADR-0031: 输出设置（音量 / 倍速）是跨媒体实例共享的单份状态

- 状态：已接受（2026-09-19）
- 相关：ADR-0022（App.vue 组合根边界——跨模块用运行时回调解耦）、ADR-0026（四路互斥与乐观游标）、ADR-0027 / ADR-0028（媒体模型泛化与视频原生直放）

## 背景

**现象**：底栏的音量滑杆与倍速控件对视频内容完全无效 —— 拖动或切换时视频的音量与播放速度都不变。

**根因（代码级事实，不是"绑定坏了"）**：输出设置的唯一所有者是 `useAudioPlayer`
（`volume = ref(0.2)` / `playbackRate = ref(1)`），它的四个写入点
（`onVolumeChange` / `onPlaybackRateChange` / `setVolume` / `setPlaybackRate`）**全部只写**
`App.vue` 里那个隐藏的 `<audio>`；`useVideoPlayer` 里不存在 volume / playbackRate 的任何状态或 API，
对视频元素（`ownerElement`）的全部操作只有 `src` / `currentTime` / `play` / `pause` / `load`。
**控制面从未接上第四路** —— 而不是某条链路断了。

对照很直观：`App.vue` §2.5 早已把标题、歌手、封面、进度、时长、播放态、播放/暂停、拖进度
**全部按 `currentMediaIsVideo` 分派**（形状为"投影当前媒体 + 分派动作"）；音量与倍速只是当年漏掉的两项。
`VideoPlaybackPanel` 自己的注释也写着"不做第二套播放控制（播放/暂停/进度留在底栏播放条的既有实现里）"
—— 本 ADR 正是把这句话补完。

三条决定方案形状的关键约束：

1. **底栏是全应用唯一的音量/倍速控件**：`PlayerControls.vue` 只被 `BottomPlayerBar.vue` 使用；
   底栏 `z-50` 高于全屏面板 `z-40`，所以"搜索页右栏播视频"与"全屏面板播视频"两种状态下它都在视野内可点。
2. **`<video>` 有两个宿主**（全屏面板 / 搜索页右栏），开关面板会**销毁并新建**元素
   （`canHost: !isNowPlayingOpen`）→ 输出设置必须能回填到新元素，否则"切个页面倍速就没了"。
3. **"一份值、多个媒体实例"在本仓是既成模型**：两路影子实例已经在用
   `watch(options.volume, …, { immediate: true })` 把主播放器的音量扇出到自己的 `new Audio()`。

## 决策

### 1. 输出设置是**一份共享状态**，不按媒体类型分治

`volume` / `playbackRate` 继续归 `useAudioPlayer`；`<video>` 作为**第四个被扇出的媒体实例**接入
（前三个：主 `<audio>`、影子一、影子二）。语义上把它们归为**输出设置**：作用于「当前媒体」所在的媒体实例，
是**输出侧属性**，不是媒体条目的属性 —— 这与"同一时刻只有一路出声"（ADR-0026）的心智一致。

### 2. 注入形状：`UseVideoPlayerOptions` 新增两个**必填** `Ref<number>`

与 `useShadowReading` 的 `volume` 选项同形、同样必填，由组合根接线（ADR-0022）：

```ts
const video = useVideoPlayer({
  resolveVideoUrl: getSongVideoUrl,
  volume: audio.volume,           // ← 与两个影子实例同一份 ref
  playbackRate: audio.playbackRate,
  stopOtherPlayback: () => { /* … */ }
});
```

必填是**刻意**的：漏接会在编译期暴露，而本次 bug 的成因正是"少接了一路"。
未被装配时的兜底是 `ref(1) / ref(1)` —— 那不是策略值，而是媒体元素的自身默认
（兜底的作用是"别去改元素"，同 `stopOtherPlayback: () => {}` 的语气）。

### 3. 三个落点，各挡一类失效（缺一不可）

| 落点 | 挡住的失效 |
| --- | --- |
| 输出设置的 watcher（首次装配时注册一次，与 `playbackOptions` 共用"装配一次、不覆盖"规则） | 用户拖音量 / 切倍速不实时生效 |
| `attachVideoElement` | 开关全屏面板换元素后，新元素丢掉当前值（倍速打回 1.0） |
| `handleElementLoadedMetadata` | 一次载入算法跑完后元素状态被重置（与音频侧 `useAudioPlayer.handleLoadedMetadata` 同形、同理由） |

值域口径：音量按规范钳到 `[0, 1]`（越界抛 `IndexSizeError`）；倍速只挡 `≤ 0` 与非有限值
（抛 `NotSupportedError` / 被引擎忽略）。**0.5–2.0 是控件的范围**，由 `useAudioPlayer` 的写入侧钳制，
不在元素层重复实现。

### 4. 刻意不做的四件事

- 视频**不自持** `videoVolume` / `videoPlaybackRate`。
- **不持久化**输出设置（与音频侧现状一致）。
- **不动** `preservesPitch`（Chromium 默认 `true`，即倍速保持音高；写它等于无谓扩散）。
- **不补**影子实例的倍速（见"负面"）。

## 后果

### 正面

- **底栏一行不改**（`App.vue` 的绑定与 `playbackRateDisplay` 都不动）、**音频写入路径一行不改**
  → 对已验收的音频链路零回归面。改动只落在 `useVideoPlayer` 的注入侧与装配处。
- 视频音量/倍速**实时生效**：两者都是元素的实时属性，改它们不需要 seek、换源或重载。
- 字幕行居中跟随由 `videoCurrentTime` 驱动，倍速后自动适配 —— 无需为倍速加任何代码。
- "少接一路"这类失效在**结构上**被消除：扇出挂在单一源的 watcher 上，将来新增媒体实例只需在装配处
  多传同一份 ref，而不必在每条写入路径上记得多调一次。

### 负面 / 需要接受

- **视频首次播放沿用音频那份输出设置**：音量默认 `0.2`，即视频初始偏轻，需要用户自己往上推。
  这是"一份共享值"的直接代价（该默认值本身在本仓无文档解释，见"已知债"）。
- **新不变量：`<video>` 只有在被宿主 attach 之后才能收到输出设置**。宿主未挂载时拖滑杆只改状态，
  回填发生在 attach —— 这是决策 3 的 ②，也是"元素归宿主、状态归单例"这一既有设计的必然推论。
- **影子实例音量跟随、倍速不跟随**是刻意的不对称：影子播的是"单句片段"，倍速会改变片段时长与
  可听性语义，属于产品决策。本 ADR 把它登记为**已知不对称**，不是遗漏。

### 未受影响（显式确认）

- **四路互斥不变**：已核对全部 `stopOtherPlayback` / `pauseVideo` / `stopVideo` / `cleanup`，
  互斥路径**从不写** volume / playbackRate —— 因此不存在"起播把用户音量清掉"的竞态，
  本次修复也不需要碰互斥接线。
- 队列模型、游标、滚动纪律（ADR-0025）、底栏与面板的布局及 z 序全部不变。
- `UseVideoPlayer` 的**消费侧**形状（注释里标注"形状冻结"的那一半）不变；本次只扩了**注入侧**
  `UseVideoPlayerOptions`。
- 不涉及 `packages/*`、索引、分词、schema、`main/**` 与 preload → **无需重建索引**。

## 备选方案与为何否决

| 备选 | 否决理由 |
| --- | --- |
| 视频自持 `videoVolume` / `videoPlaybackRate`，底栏按 `currentMediaIsVideo` 分派 | 全应用出现两份音量；底栏绑定必须改成分派式，且滑杆会在切换媒体时从 `0.2` 跳到 `1.0`（看着像 bug 复发）；这是 §2.5"投影当前媒体"之外的第二条路子，与既有形状分叉 |
| 在 `App.vue` 的处理器里写音频之后再显式调一次视频 | 等于新增"第 5 个音量写入点"；下一条新增写入路径必然又忘掉 —— 与本次 bug 同一成因 |
| 把 `volume` / `playbackRate` 上提到新的 `useOutputSettings` composable | 两路影子已在消费 `audio.volume`，搬家的回归面大于收益；本决策（一份值 + 扇出）不因此改变，搬家只是改地址 |
| 用 `<video>.defaultPlaybackRate` 兜住"载入可能重置倍速" | 不必先查证载入到底重不重置；在 `loadedmetadata` 重新断言的覆盖面等价，且少掉"下一次载入用哪个值"这一隐含语义 |
| 在元素层也钳 `0.5–2.0` | 那是控件范围，会在两处重复实现；元素层只该挡规范不允许的值 |
| 给影子实例一并补倍速 | 超出本 bug 范围，且会改变"单句片段播多久"的既有语义 |

## 已知债 / 待办

- 输出设置**不持久化**（与音频侧同）：重启后回到 `0.2 / 1.0`。
- 音量默认 `0.2` 在本仓**无文档解释**，而它现在同时决定视频的初始电平。若要调整，那是一个
  **同时影响音频**的独立决策，需单独走一次。
