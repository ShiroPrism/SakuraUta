# Implement — Anki 制卡弹窗重构

## Pre-flight

- [x] 读取 `implement.jsonl` 中的规格文件；确认工作区干净、`task.py current` 指向本任务。
- [x] 启动前确认无其它并行窗口改动 `apps/desktop/src/renderer`。

## 1. 纯文件移动（第一个 commit）

- [x] `mkdir -p apps/desktop/src/renderer/components/anki`
- [x] `git mv apps/desktop/src/renderer/components/AnkiCardModal.vue apps/desktop/src/renderer/components/anki/AnkiCardDialog.vue`
- [x] 更新相对 import（只改路径，不改行为）：
  - `./ui/input` → `../ui/input`
  - `../types/lyrics.js` → `../../types/lyrics.js`
  - `../utils/apiClient.js` / `lyricLines.js` / `ankiAudioRange.js` → `../../utils/...`
- [x] `App.vue`：import、模板标签、`InstanceType`、`ankiModalRef` → `ankiDialogRef`。
- [x] `router.ts` 注释同步 `AnkiCardModal` → `AnkiCardDialog`。
- [x] `pnpm typecheck` + `pnpm --filter @okashi/desktop build`。
- [x] Commit：`refactor(desktop): 抽离 AnkiCardDialog 到 feature 目录`（只含移动 + 引用更新）。

## 2. Dialog 原语迁移（第二个 commit）

- [x] `AnkiCardDialog.vue` 模板：
  - [x] 用 `Dialog :open="visible"` + `DialogScrollContent` 包裹；内容 class 见 design §2。
  - [x] `DialogHeader` + `DialogTitle` + `DialogDescription`；`pr-14` 给原语关闭按钮留位。
  - [x] 删除 `<Teleport>`、自建 backdrop、自建 X 按钮、`X` 图标 import。
  - [x] `@update:open` → `handleDialogOpenChange`，false 时调用 `handleClose`。
- [x] 脚本：删除 `onUnmounted`、`handleKeydown`、`document.addEventListener`；保留 `onMounted` 初始加载与 `watch(visible)`。
- [x] 保留：快速 ±N、勾选、Back 预览、牌组输入、提交反馈、`isSubmitting` 关闭 guard、`setFeedback` expose。
- [x] 关闭按钮、Esc、外部点击都只走 `handleClose` 守卫。
- [x] 如底栏仍未被覆盖：把共享 `DialogScrollContent` overlay/content 的 `z-50` 提到 `z-[60]`，不要 fork 第二套。（实测 `z-50` + portal 顺序已足够，未改原语）

## 3. 命中行自动定位

- [x] 列表容器加 `ref="lyricListRef"`；行加 `:data-line-time="line.time"`。
- [x] 新增 `scrollToHitLine()`（rect 差值居中；`Math.max(0, ...)` 钳位）。
- [x] `loadLyrics()` 完成（`isLoadingLyrics=false`）后 `await nextTick(); scrollToHitLine()`。**不要用 `requestAnimationFrame` 作为唯一触发**：Electron 窗口在后台/被遮挡时 rAF 会被节流，实测会导致不滚动。
- [x] 确认重复打开会重新定位；首行 / 末行不越界。

## 4. 文档与版本

- [x] `change-log/0.64.2.md`：Dialog 复用、底栏覆盖、自动定位、组件抽离、验证证据；如有 z-index 原语调整一并记录。
- [x] `package.json` 与 `apps/desktop/package.json` → `0.64.2`。
- [x] 不新增 ADR（复用既有 Dialog 契约，无新抽象）。

## 5. 自动化验证

> 构建机 C 盘紧张：命令前设 `TEMP=F:/tmp TMP=F:/tmp`。

- [x] `pnpm typecheck`
- [x] `pnpm check:architecture`
- [x] `pnpm check:renderer`
- [x] `pnpm --filter @okashi/desktop build`

## 6. Electron 实机验收（1920×1080）

- [x] `pnpm dev:desktop`（或复用现有 dev 实例，确保 renderer 已热更新）。
- [x] 搜索一个命中句较深的词，从命中卡打开 Anki 弹窗。
- [x] 截图：底栏被 overlay 遮暗；弹窗完整可见；无自建 backdrop 第二层。
- [x] DOM 证据：
  - [x] `elementFromPoint` 在底栏中心命中 dialog overlay；
  - [x] overlay / content 的 computed `z-index` 与 portal 顺序；
  - [x] 目标行 rect 中心与列表容器中心差 ≤4px；
  - [x] `document.activeElement` 在 dialog 内；Esc 后回到触发按钮。
- [x] 键盘：Tab / Shift+Tab 循环、Esc 关闭；外部点击关闭。
- [x] 行为回归：±N 行、勾选、预览、牌组输入、提交按钮禁用态；提交中 Esc / 外部点击不关闭（可 stub 或观察 guard）。
- [x] 证据存任务目录（截图 / 测量值）；**不执行真实 Anki 提交**。

## 7. Review Gate

- [x] 步骤 1 单独提交后再做步骤 2；diff 无越界（不改提交链路 / 后端 / 其它页面）。
- [x] 自动化全绿后再做实机验收。
- [x] 实机证据齐全后进入 Phase 3 收尾（change-log / commit / archive）。

## 8. ±N 选行替换（follow-up，2026-11-09）

- [x] 新增 `utils/ankiLyricSelection.ts` 的 `selectRangeTimes`：每次从空集合计算命中行 ±N（含命中行），返回新 Set；命中行缺失返回 null。
- [x] `AnkiCardDialog.selectRange` 改为直接替换 `selectedTimes`，不再在旧选择上 add。
- [x] 新增 `apps/desktop/tests/anki-lyric-selection.test.mjs` 4 例（±3→±1、首尾钳位、缺失、range 0）。
- [x] CDP 实测：初始 1 行 → ±3 7 行 → ±1 3 行；`change-log/0.64.3.md` + 版本 0.64.3。

## 9. 搜索页横向滚动（follow-up，2026-11-09）

- [x] 定位：`SearchInputHistoryPanel` 隐藏测量副本（`opacity-0 absolute`）撑大 `MAIN` 的 `scrollWidth`；不是 Dialog 层级问题。
- [x] 历史容器加 `overflow-clip [overflow-clip-margin:6px]`，裁掉测量副本但保留 chip 删除按钮溢出。
- [x] CDP 实测展开 / 收起两态 `MAIN.scrollWidth = clientWidth = 1444`；证据 `research/horizontal-scroll-verification.json`。

## 10. 弹窗列表精修（follow-up，2026-11-09）

- [x] 删除 Back 预览块，列表 `flex-1` 获得全部剩余高度；实测 403→486 / 621→703。
- [x] 列表项重做：8px 卡片、选中 `brand-subtle` + `brand-muted` token、原文 14/24、译文 12/20 同列（移除 `pl-[3.25rem]`）、命中行「命中」徽标、未选中 hover `surface-3`。
- [x] 快捷栏加入 `已选 X 行`；不新增第二层预览。
- [x] 1920×1080 截图与 DOM 证据：`research/dialog-list-1920x1080.png`、`research/list-refactor-verification.json`（测试曲目无译文，译文对齐按同列 DOM 结构验证）。

## Rollback Points

- 文件移动与行为改动分开提交；任一步可单独 revert。
- 若 Dialog 原语在 Electron 下有无法接受的布局回归，回退到第二个 commit 之前，保留纯抽离提交。
