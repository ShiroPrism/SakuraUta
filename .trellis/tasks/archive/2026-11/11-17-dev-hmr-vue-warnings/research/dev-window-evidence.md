# 开发窗口问题现场记录

日期：2026-11-17

## 1. HMR 重复 App 实例

在视频字幕任务实现期间，开发窗口出现以下状态：

- `document.querySelector('#app').__vue_app__._instance.uid === 0`
- 可见命中 DOM 的 `__vueParentComponent` 链最终指向 `App` uid `15514`
- 两个实例的搜索状态分叉：
  - 当前 App：`searchQuery = 可愛い`，`results.length = 90`
  - 可见 `SearchView` props：`searchQuery = 薫`，`results.length = 24`

点击可见视频「入队播放」后：

- 队列仍停留在旧的 `tracks / library` 模式；
- `<video>` 元素开始播放并定位到命中时间；
- 底栏/当前媒体仍显示旧音频；
- `audio.currentPlayingHit` 仍为旧音频命中，`video.currentVideoHit` 为空。

`location.reload()` 后：

- 当前 App 查询与可见 SearchView props 均为空；
- 搜索「薫」后点击视频「入队播放」：队列切到 `hits`、`currentQueueIndex = 0`、`currentVideoHit.time = 498.1`、`currentMediaIsVideo = true`、面板打开、视频起播。
- 先播放音频再点视频「入队播放」：`audio.currentPlayingHit` 变为 null，`currentMediaIsVideo = true`，`<video>` 起播。
- WebDAV 视频 + 远端字幕：`videoDisplayLines = 1753`、`currentVideoActiveLineIndex = 1142`、`videoError = null`、`<video>` 起播。

## 2. Vue 警告

干净实例仍持续出现：

```text
[Vue warn]: Invalid prop: type check failed for prop "tokenizationPinnedLineTime".
Expected Number | Null, got Object
```

一次会话中记录到 332 次。该警告与视频切换无关，但会污染开发态告警面，并可能影响分词面板的钉住行逻辑。

## 3. 当前判断

- 视频「入队播放」不是根因；产品逻辑在干净实例上通过。
- 开发态根因优先检查 `apps/desktop/src/renderer/main.ts` 的 HMR dispose / mount 生命周期。
- `tokenizationPinnedLineTime` 优先检查 `App.vue` 向 `NowPlayingOverlay` 传递时是否漏了解包。

## 4. 复现/验证入口

- Playwright Electron MCP 已连接 `http://127.0.0.1:5173/#/search`。
- 通过 `document.querySelector('#app').__vue_app__._instance` 检查当前 App uid。
- 通过可见 DOM 的 `__vueParentComponent` 链检查是否与当前 App 同源。
- 通过 `search.runSearchFromHistory('薫')` / `('可愛い')` 装载可复现的视频命中。
