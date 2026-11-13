# 播放队列首开自动居中失效

## Goal

修复播放队列在**首次打开**（当前 `queueRevision + mode` 无滚动快照）且当前项不是第 0 条时，`restoreScroll(0)` 在 `nextTick` 覆盖自动居中的问题；命中与曲目两种模式都受影响。修复后当前项应在首开时可见/居中，同时保留快照恢复与用户点击不滚动等既有纪律。

## 背景 / 复现

- 实机 hits：搜索 `君` → 点第 100 个「入队播放」→ 面板默认分词 → 点队列按钮首开队列 → `scrollTop = 0`，当前命中行在视口下方 7241px，未居中。
- 原因：`PlaybackQueueList.vue` 的 `[queueRevision, queueMode]` watcher（`immediate`）在没有快照时 `restoreScroll(0)` 走 `nextTick`，晚于 `onMounted` 的 `scrollActiveIntoView`，把居中覆盖。hits/tracks 共用该路径（0.69.0/0.69.1 之前就存在）。
- 口径冲突：`DESIGN.md` 的「队列整体替换回顶」与队列列表「打开页签的首屏落位显示当前项」在替换场景下不一致；本任务需要明确。

## Requirements

### R1 首开定位

- 无快照且 `currentIndex >= 0`：首开 / 重挂载后当前项必须可见并尽量居中（hits 用 DOM 行 + 有界重试；tracks 用 `index * ROW_HEIGHT - (clientHeight - ROW_HEIGHT) / 2` 数学定位）。
- 无快照且 `currentIndex = -1`：回顶 0。
- 有快照：沿用快照恢复（hits `scrollTop + renderLimit`；tracks 只恢复 `scrollTop`）。

### R2 队列整体替换

已定（2026-11-14）：替换后若新队列有当前项（`currentIndex >= 0`），**当前项居中**；若 `currentIndex = -1`，回顶。`DESIGN.md` 的「整体替换回顶」修订为「替换不沿用旧队列位置；有当前项时定位当前项，无当前项时回顶」。

### R3 保持

- 用户点击行不滚动（`suppressScrollForIndex`）；`currentIndex = -1` 不消费抑制；切页签 / 关面板恢复快照；队列来源、当前行高亮、0.69.1 的虚拟窗口与 200 前缀均不变。
- 不改 hits 后端分页 / 队列模型。

### R4 测试 / 文档 / 版本

- 测试：把「无快照时回顶还是定位当前项」的决策抽成一个可测纯函数（例如 `resolveQueueInitialScroll({ snapshot, currentIndex })`），单测覆盖三种情况：无快照 + index>=0 → 定位当前；无快照 + index=-1 → 0；有快照 → 快照值。组件内只消费该决策，避免纯时序测试。
- 文档：`DESIGN.md` Queue List Scroll Memory、`.agents/skills/project-verify/references/desktop-playback.md`、`change-log/0.69.2.md`、root 与 `apps/desktop/package.json` 0.69.2。
- 验收：实机 hits 第 100 个「入队播放」首开队列 → 当前行可见/居中；tracks 首开同理；快照恢复、点击不滚动、200 前缀/虚拟窗口不回归。

## Non-goals

- 不改 0.69.1 的虚拟窗口步长 / 200 前缀；不改 hits 后端分页；不抽共享虚拟列表；不改队列模型。
- 不修 80/76 步长漂移（另案）。

## Acceptance Criteria

- [ ] 无快照 + `currentIndex >= 0`：首开/重挂载后当前项可见且尽量居中（hits 与 tracks 各实测一次）。
- [ ] 无快照 + `currentIndex = -1`：回顶。
- [ ] 有快照：恢复原 `scrollTop`（hits 同时恢复 `renderLimit`）。
- [ ] 队列替换行为按 R2 确认后的口径执行；用户点击不滚动、`-1` 不消费抑制不回归。
- [ ] 纯决策函数单测覆盖三种情况；`pnpm typecheck && pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、desktop build 通过。
- [ ] 文档与 0.69.2 change-log 同步。

## Resolved Decisions

- R2 替换口径：有当前项时居中，无当前项时回顶（2026-11-14 用户确认）。

## Notes

- 轻量任务：PRD-only。
- 0.69.0 / 0.69.1 已提交；本任务 0.69.2。
- Main 直开发；归档用 `--skip-branch-validation`。
