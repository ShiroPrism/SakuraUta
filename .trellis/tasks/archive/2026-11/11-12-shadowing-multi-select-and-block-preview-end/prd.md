# 修复多选歌词与听本段的播放终点

## Goal

修复歌词元信息面板多选播放每句 seek 导致的断续，以及段落解析「听本段」因 sidecar `block.endTimeMs` 等于末行开始时间而总是切掉最后一句的问题；两处终点都改为可听的实际句尾，并补回归测试、契约 spec 与 change-log。

## 根因

1. **多选播放一卡一卡**：`LyricsMetadataPanel.getEntryEndTime` 把每句终点固定为「下一句开始 − 0.2s」。相邻所选行的段终点与下一段起点永不相等，`useShadowReading.mergeConsecutiveSegments` 无法合并，每句都触发一次 pause/seek/play，听感上就是逐句卡顿。期望是连续所选合并为一个连续区间：首句开始 → 末句下一句开始。
2. **听本段切掉最后一句**：`getGrammarBlockPreviewRange` 直接用 sidecar `block.endTimeMs` 作为试听终点。grammar sidecar 的生成口径（make-skills `lyrics-grammar-sidecar` 的 draft-contract 示例与 selftest）把 `endTimeMs` 设为块内最后一行 `timeMs`（开始时间），因此试听在末行开始处就结束；单行块还会因 `startTimeMs === endTimeMs` 直接被判为「时间范围无效」。末行的可听结束必须回到展示行的三级口径（自带 `endTime` > 下一行 − 0.2s > 兜底 5s）。

## Requirements

- **R1 多选播放 / 循环所选**：连续选中的歌词行合并为单个连续段；首段起点 = 首句开始，末段终点 = 最后所选句的下一句开始（无下一句时走播放侧 5s 兜底）。非连续选择仍按段跳过未选句，不得新增「播放中间未选句」的行为。
- **R2 听本段**：预览终点 = `max(block.endTimeMs, 块内最后一行在展示行口径下的可听结束)`。`startTimeMs === endTimeMs` 的单行块在能推导末行结束时必须可试听；无法推导且区间非正时仍禁用。
- **R3 共性**：不得改 `useShadowReading` 的暂停/恢复、三路互斥、尾界钳制（终点前 1ms 发布）、循环、失败零副作用语义；不得引入第二份歌词结束口径，复用 `getDisplayLineEndTime`。
- **R4 范围**：只改 renderer（components / utils / tests）+ 契约 spec + change-log；不涉及 HTTP / IPC / DB / sidecar schema / 索引重建。

## Acceptance Criteria

- [ ] 选中连续 N 行点「播放所选」时只 seek 一次（段列表为单段），从首句开始连续播到末句下一句开始。
- [ ] 非连续选择（如第 1、3 行）仍为两段，跳过第 2 行。
- [ ] 多选末句为全曲最后一行时走 5s 兜底并能正常自停。
- [ ] 「听本段」在 `block.endTimeMs == 末行开始时间` 的真实 sidecar 上能播完末行，末行高亮可以到达。
- [ ] 单行块（`startTimeMs === endTimeMs`）可试听并播完该行。
- [ ] 块 `endTimeMs` 显式大于末行结束时保留原终点。
- [ ] 无效 / 反向 / 非有限区间仍禁用试听。
- [ ] 新增纯函数回归测试覆盖段构造与预览区间；`pnpm check:renderer`、`pnpm --filter @okashi/desktop typecheck`、`pnpm check:architecture` 通过。
- [ ] 能实机时在桌面端验证连续/非连续多选与听本段；不能实机则明确说明。

## 追加需求（2026-11-12，用户截图反馈）

- **R5 歌词元信息多选指针**：多选开启时，行正文（歌词文本区域）的鼠标样式必须是 `pointer`；未开启多选时保持文本选择光标，不改可选中性。
- **R6 段落原文行点击试听**：段落详情的学习块原文行可点击，hover 文本时为 `pointer`；点击从该行开始播放到本段可听结束（与「听本段」同一终点口径），复用 `useShadowReading` 与 `grammar-block:${blockId}` key。再次点击同一条正在试听的行 = 停止；点击同段另一行 = 从新行重新起播；点击仍属同一预览所有权，头部「听本段」在试听中显示「停止试听」并可停止。元数据块、无效区间的行不可点击。不得改变原文行的固定尾部状态列与行高几何。

## Acceptance Criteria（追加）

- [ ] 多选开启时行正文 hover 为手型；关闭多选后恢复文本光标。
- [ ] 学习块原文行点击后从该行起播到本段结束；首行、末行、单行块均可播。
- [ ] 同段另一行点击会从新行重新起播；同一条正在试听的行再次点击停止。
- [ ] 试听中头部显示「停止试听」，点击后停止；左侧分词与详情当前句从点击行开始跟随。
- [ ] 元数据块与无效区间不出现手型、不响应点击；原文行布局/状态列/行高不变。

- **R7 歌词元信息当前播放行高亮**：全屏播放面板的「歌词元信息」页签按 `activeLyricIndex` 高亮当前播放行（与滚动歌词 / 段落解析同一时点），使用品牌色文本 + brand-subtle 底 + 非颜色文字/图标标记（如「当前句」），并与搜索命中、多选选中在语义与线索上区分。搜索页不得接收该播放行派生状态（ADR-0023）。

## Acceptance Criteria（R7）

- [ ] 全屏播放面板切到「歌词元信息」时，当前播放行有可见高亮与「当前句」标记，随播放推进移动。
- [ ] 搜索页右栏不出现播放行高亮；搜索命中仍走既有 `selectedEntryTime` 口径。
- [ ] 多选勾选、搜索命中、当前播放行三种状态可共存且各有非颜色线索；当前行不改变行高/列宽。
- [ ] `pnpm check:renderer`、desktop typecheck、`pnpm check:architecture` 与 build 通过；能实机则验证高亮随播放移动。

## Notes

- 追加两项交互（R5/R6）沿用同一任务，版本保持在未发布的 0.68.1；change-log 同版本合并。
- 轻量 bug fix，PRD-only；不新增全局状态、第二份歌词结束规则或新 package。
- 关键文件：`apps/desktop/src/renderer/components/LyricsMetadataPanel.vue`、`apps/desktop/src/renderer/utils/lyricLines.ts`、`apps/desktop/src/renderer/utils/grammarPanel.ts`、`apps/desktop/src/renderer/components/GrammarSidecarPanel.vue`、`apps/desktop/tests/grammar-panel.test.mjs`、`.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md`、`change-log/0.68.1.md`。
- 版本 0.68.0 → 0.68.1；只改 root 与 `apps/desktop/package.json` 两处。
- 附带修复：`tests/check-playback-interlude.mjs` 的制卡 payload 期望补上 `pos`（上一提交已让 `useWordDetailPopup` 透传词性，测试期望未同步，导致该门禁在 HEAD 上已红）。
