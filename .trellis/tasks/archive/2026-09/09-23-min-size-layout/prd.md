# 最小窗口尺寸下布局完整可见且可交互

> 父任务：`.trellis/tasks/09-23-window-resize-ux`。
> **状态：planning，且被一条取证项阻塞** —— 见 §「阻塞项」。

## Goal

窗口被拖到最小尺寸时，所有界面元素**完整可见**（不被裁剪、不溢出）且**可正常交互**（不被遮挡、可点击）。

## 当前事实

主进程窗口配置（`apps/desktop/src/main/windows/mainWindow.ts:26-38`）：

```js
new BrowserWindow({ width: 1200, height: 800, minWidth: 900, minHeight: 700, frame: false, titleBarStyle: 'hidden' })
```

⇒ 「最小尺寸」= **900 × 700**（layout viewport，`frame:false` 下内容即窗口）。

## ⚠️ 阻塞项：**缺陷未能复现**，需要用户提供复现信息

2026-09-23 用 CDP `Emulation.setDeviceMetricsOverride`（`dontSetVisibleSize: true`）把 layout viewport 设成
`900×700`，扫描全部 7 个顶层路由 × **侧栏收起 / 展开两种状态**：

| 路由 | 页面级横向溢出 | 硬裁剪 | 被遮挡的交互元素 |
|---|---|---|---|
| `#/search` / `#/songs` / `#/folders` / `#/word-stats` / `#/gojuuon` / `#/tokenization` / `#/settings` | 0 | 仅 `App.vue:4` 背景层（`transform: scale(1.08)` 被自己的 `overflow-hidden` 裁掉 = **预期**） | 0 |

补充测过的：

- **词卡弹窗**（`fixed w-[360px] max-w-[90vw]`）：完全落在视口内，无溢出。
- **底栏三段**：223 / 382 / 223px，`barOverflow = 0`。
- **播放面板**（`fixed inset-0`，两列 422 + 422）：无溢出；左栏切「分词」后 `ok-sentence-collapse` 处于
  `is-collapsed` 态、内部内容被 `overflow:hidden` 裁掉 —— 这是**折叠的预期行为**。

**唯一「紧」但不是缺陷的点**：`GojuuonView.vue:3` 左栏固定 `w-[420px] shrink-0`，侧栏展开时
右栏只剩 **183px**（`needW = 182`，未溢出但很挤）。

⇒ 因此**无法**把「部分元素显示不全 / 无法点击」定位到具体组件。凭猜修改会造出一堆无证据的改动，
且无法证明修好了（没有可对拍的失败断言）。**需要用户给出复现信息**：

1. **哪个页面或哪个面板**（若涉及播放面板 / 词卡弹窗，请说明当时的操作路径）；
2. **窗口当时的确切尺寸**（是否就是 900×700？还是更小 / 更宽但更矮？贴靠半屏？）；
3. **侧栏是收起还是展开**；
4. **看到的具体症状**：哪个元素被裁掉 / 溢出到哪 / 哪个控件点不动。

## Requirements

- **R1** 在 `900×700`（最小尺寸）下，不存在被 `overflow: hidden` 祖先**硬裁剪**且**无法通过滚动看到**的元素。
- **R2** 在 `900×700` 下，所有可交互元素（`button` / `a[href]` / `input` / `select` / `textarea` /
  `[role=button|tab|option|menuitem|switch|checkbox]`）在其所在滚动容器的**可视区内**均可被命中
  （`document.elementFromPoint` 返回它或其后代），未被无关子树遮挡。
- **R3** 页面级横向溢出为 0：`documentElement.scrollWidth <= clientWidth`。
- **R4** **不得**通过抬高「最小尺寸」下限来回避问题（`minWidth` / `minHeight` 不作为主要手段）——
  根因若在布局，抬高下限只是把它推到更宽的屏幕，在别的尺寸下同样成立。
- **R5** 交付一个可复现探针，**且必须经过「旧行为对拍」**：修好之前它必须变红。

## Constraints

- **可能改变既定视觉的要先问**：窄窗下的降级手段（换行 / 折叠 / 横向滚动 / 隐藏次要信息）都会改变
  既定排版，属于需要用户裁定的范围，不得自行决定。
- 不得改动播放 / 队列 / 搜索的**行为**（只允许改版式）。
- 不得改动 `DESIGN.md §6` 之外既有的动效契约。
- 最小尺寸下限若确实需要调整，须走 `mainWindow.ts` 且写明理由；**不得**与子任务 `09-23-resize-smooth` 的
  改动混在一起。

## Acceptance Criteria

> 待复现信息到位后补全并**逐条编号**（当前为空是诚实的：没有可判定的缺陷目标时写出来的 AC 只能是空话）。

- [ ] AC1（待补）
- [ ] AC2（待补）

## Notes

- 产物放置纪律（0.32.4）：CDP 探针属环境相关工具 → `scripts/probe-35-min-window-size.mjs`，
  并在根 `package.json` 加 `probe:min-window-size` 入口。
- 测量脚手架的三个假阳性陷阱必须避免（详见
  `../09-23-resize-smooth/research/2026-09-23-窗口缩放取证.md` §5）：
  ① 别把「滚动出屏」当「被裁剪」；② 别把「浮层有意遮盖」当「被遮挡」；③ 别按属性名扫描过渡而漏掉 `all`。
