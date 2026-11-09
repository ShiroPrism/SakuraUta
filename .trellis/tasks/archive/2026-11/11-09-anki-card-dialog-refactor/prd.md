# Anki 制卡弹窗重构：共享 Dialog、命中行定位与组件抽离

## Goal

把 Anki 制卡弹窗从自建 Teleport 浮层迁移到项目既有 `components/ui/dialog`，修复遮罩盖不住底部播放条的问题；打开后自动定位到命中歌词行；并将组件抽离到 `components/anki/`，供后续页面复用同一单实例入口。

## Background

- 当前 `components/AnkiCardModal.vue` 自建 Teleport：遮罩 `z-40`，底栏 `z-50`，所以弹窗打开时底部播放控件仍可见、未被遮罩覆盖。
- 自建弹窗没有使用 `components/ui/dialog`，缺少统一的 200ms 淡入 + 8px 上移动画、focus trap、Esc / 点击外部关闭与关闭后焦点归还。
- 歌词列表是内部滚动容器，打开时不会滚动到命中行；命中句较深时用户需要手动找。
- 组件位于 `components/` 根目录，只由 App 全局挂载；需要抽到 feature 目录，保持单实例并让后续页面继续通过现有 `openAnkiModal` 入口打开。

## Requirements

- R1. 迁移到 `components/ui/dialog` 的 `Dialog` + `DialogScrollContent`：复用其 overlay / 进出场动画 / focus trap / Esc / 点击外部 / 关闭按钮与焦点归还；删除自建 Teleport、遮罩、关闭按钮与 document keydown。
- R2. 弹窗打开时遮罩必须覆盖底部播放条（含视觉遮暗与点击拦截），弹窗内容在底栏之上。
- R3. 歌词加载完成后自动把命中行（`hitTime`）滚动到列表可视区中部；首行 / 末行按边界钳位；重复打开重新定位。
- R4. 抽离为 `apps/desktop/src/renderer/components/anki/AnkiCardDialog.vue`；App 仍是唯一 host，`useAnki` / `openAnkiModal` 公共 API 不变，其它页面无需改调用方式。
- R5. 保持现有全部行为：快速 ±N 行、勾选、Back 预览、牌组输入、提交反馈、提交中禁止关闭、成功后 1.8s 自动关闭、payload 与提交链路不变。
- R6. 新增 `change-log/0.64.2.md`，版本号升 0.64.2；按仓库规则把文件移动与行为改动分开提交。

## Non-goals

- 不做每页多实例 Host，不改 `useAnki` 公共 API。
- 不重新设计弹窗视觉；只对齐 DESIGN.md 已登记的 Dialog 形制。
- 不改 Anki 提交 payload、音频切片、后端 handler 或 note type。
- 不写入真实 Anki；本次验收只做 UI 行为与 DOM 证据。

## Acceptance Criteria

- [x] Electron 1920×1080 实测：弹窗打开后底部播放条被 overlay 遮暗且无法点击；弹窗内容完整可见。
- [x] DOM 证据：`elementFromPoint` 在底栏中心命中 dialog overlay；overlay / content 的 `z-index` 与 portal 顺序符合预期。
- [x] 弹窗使用 `DialogScrollContent`：入场 200ms 淡入 + 8px 上移；Esc、点击外部、关闭按钮均可关闭；Tab/Shift+Tab 焦点被困在弹窗内，关闭后回到触发按钮。
- [x] 打开命中句位于列表下方时，列表自动滚动使命中行居中（允许 ±4px）；首行 / 末行钳位；重新打开重新定位。
- [x] 快速选中、勾选、预览、牌组输入、提交按钮禁用态与反馈文案与重构前一致；提交中关闭被阻止。
- [x] 快速范围是**替换**语义：±3 后点 ±1 只保留 3 行（CDP 实测 7→3），不会叠加旧选择。
- [x] 搜索页无横向滚动：历史展开 / 收起两态 `MAIN.scrollWidth == clientWidth`；隐藏测量副本被 `overflow-clip` 裁切。
- [x] 删除 Back 预览；列表高度增加（实机 403→486、1920 621→703）；选中行用 `brand-subtle` + `brand-muted`，命中行有「命中」徽标；译文与原文同列（移除 `pl-[3.25rem]`）；快捷栏显示已选行数。
- [x] `pnpm typecheck`、`pnpm check:architecture`、`pnpm check:renderer`、`pnpm --filter @okashi/desktop build` 通过。
- [x] 文件移动单独 `git mv` 提交；行为改动、change-log 与版本号在后续提交。

## Notes

- 2026-11-09 用户确认：按 Trellis 建任务并规划；抽离方式选择「单实例 feature 组件」。
- 视觉事实源：`DESIGN.md` §Dialog / Modal 与 `.trellis/spec/frontend/ui-component-contract.md`。
