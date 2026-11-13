# 播放队列曲目模式全量虚拟渲染

## Goal

曲目队列（本地歌曲列表快照，1700+ 条）不再使用「200 条 DOM 前缀 + 显示更多」，改为与歌曲库页一致的虚拟列表全量渲染；命中队列保持 200 条 DOM 前缀 + 后端续页不变。

## 背景（2026-11-14 确认）

- 200 条不是查询分页：曲目队列数据本来就是全量快照；`PlaybackQueueList` 让 hits/tracks 共用 `renderLimit` + `queueVisibleCount`，只限制挂载 DOM。
- `SongListPanel` 的虚拟列表：`ROW_HEIGHT = 80`、`OVERSCAN_ROWS = 6`、表头固定在滚动容器外、容器内 spacer + `translateY(start * ROW_HEIGHT)` 内容层、只挂视口 ± overscan 行。
- 用户决定：tracks 全量显示；表头固定（和歌曲库一致）；行距对齐 80px；hits 完全不动；本任务版本 0.69.1。

## Requirements

### R1 曲目队列虚拟列表

- tracks 分支改为固定表头 + 滚动容器；容器内 spacer 高度 = `queue.length * ROW_HEIGHT`，内容层 `translateY(virtualStart * ROW_HEIGHT)`，只渲染 `[start, end)`（视口 ± 6 行）。
- `ROW_HEIGHT = 80`、`OVERSCAN_ROWS = 6`，与 `SongListPanel` 同口径；行仍为 72px 高、`mt-1` 包装层（步长 80）。
- 行内容/样式不变：编号、封面、歌名/歌手、专辑、时长、当前行品牌高亮 / 3px 状态条 / `Volume2` / `aria-current`、封面失败退 `Music`。
- tracks 不再渲染「显示更多 / 已显示 X / Y 条」；全量可滚。
- 表头移出滚动容器（不随列表滚走），列对齐保持现有 `ml/mr 15px + px-6` 口径。

### R2 hits 模式不变

- 命中队列继续 200 条 DOM 前缀 + `queueVisibleCount` / `revealQueuePage` + 底部「显示更多」/ 网络续页 +「已加载 X / Y」。
- `queuePaging.ts` 只服务 hits；注释改为 hits-only。
- hits 的分组、Anki、歌级 ▶、滚动居中、用户点击不滚动不变。

### R3 tracks 行为保持

- 点行 = 从 0 秒播放该曲；用户点击不滚动列表。
- 打开面板 / 上一条 / 下一条 / 自动推进 / 队列整体替换时，当前行自动居中（越界钳制；`currentIndex = -1` 不消费抑制）。
- 定位按钮：按固定步长计算 `currentIndex * ROW_HEIGHT - (clientHeight - ROW_HEIGHT) / 2` 并平滑滚动；不可定位时禁用与文案不变。
- 滚动记忆：沿用 `queueRevision + mode` 键；切左栏页签 / 关闭重开恢复 `scrollTop`；队列整体替换按现有口径；tracks 不再依赖 `renderLimit` 恢复。
- 封面懒加载 / 失败回退、点击抑制、当前行高亮不变。

### R4 文档 / 测试 / 版本

- `DESIGN.md` Large Queues：tracks = 全量虚拟列表（固定表头 / 80px / 视口 ± overscan）；hits = 200 DOM 前缀 + 后端续页。
- `.agents/skills/project-verify/references/desktop-playback.md`：新增 tracks 虚拟列表回归（1700+ 条全量、无「显示更多」、DOM 行数受控、定位 / 滚动记忆 / 点击不滚动）；hits 200 前缀不变。
- `.trellis/spec/frontend/index.md` 或 `library-list-contract.md`：注明 tracks 队列使用与歌曲库一致的虚拟窗口口径，队列内联同一区间算法，不新增第二份列表实现。
- 结构测试：tracks 分支无 `renderLimit` / 可见前缀 /「显示更多」；存在虚拟层（`virtualTracks` / `translateY` / `ROW_HEIGHT`）；hits 仍保留 200 前缀与「显示更多」。现有 tracks 行样式断言保留。
- root 与 `apps/desktop/package.json` 升 0.69.1；新增 `change-log/0.69.1.md`。

## Non-goals

- 不改命中队列后端分页 / ADR-0055。
- 不重构 `SongListPanel`，不抽共享虚拟列表组件（队列内联同一算法，避免动稳定列表）。
- 不改队列模型 / 游标 / 来源 / 播放互斥。
- 不恢复抽屉 / 移除能力。
- 不改 0.69.0 的底栏按钮导航行为。

## Acceptance Criteria

- [ ] 曲目队列 1700+ 条全量可滚到底；无「显示更多 / 已显示 X / Y」；任意时刻挂载行数受控（视口 + overscan，约 < 50）。
- [ ] 固定表头；列对齐；行高 / 步长与歌曲库一致（72 / 80）。
- [ ] 当前行自动居中、定位按钮、点击不滚动、切页签滚动恢复、队列替换按现有口径。
- [ ] hits 模式仍 200 前缀 + 显示更多 + 后端续页 +「已加载 X / Y」。
- [ ] 结构测试与文档同步；版本 0.69.1 + change-log。
- [ ] `pnpm typecheck && pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、desktop build 通过。
- [ ] 桌面 CDP 实测：歌曲页点歌装载整库队列 → 打开面板队列 → 1700+ 条可滚到底、DOM 行数受控、定位当前、切页签恢复、无「显示更多」；命中队列 200 前缀不变。

## 范围参考

- `apps/desktop/src/renderer/components/PlaybackQueueList.vue`
- `apps/desktop/src/renderer/components/SongListPanel.vue`（虚拟窗口参考，只读）
- `apps/desktop/src/renderer/utils/queuePaging.ts`
- `.trellis/spec/frontend/library-list-contract.md`
- `DESIGN.md:393`
- `.agents/skills/project-verify/references/desktop-playback.md`
- 测试：`song-list-play-payload.test.mjs`、`queue-paging.test.mjs`

## Notes

- 轻量任务：PRD-only。
- 0.69.0 已提交（`3fdddb7`）；本任务 0.69.1。
- Main 直开发；归档用 `--skip-branch-validation`。
