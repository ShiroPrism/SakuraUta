# 播放队列首开居中的时序研究（2026-11-14）

## 复现

- 实机 hits：搜索 `君` → 点第 100 个「入队播放」→ 面板默认「分词」→ 点底栏队列按钮首开「播放队列」。
- 结果：`scrollTop = 0`；当前命中行（`aria-current`，`@ 1:39`）在滚动容器视口下方 7241px，`currentVisible = false`。
- tracks 同路径（首开且当前项非 0 时同样会被回顶）。

## 代码时序

`apps/desktop/src/renderer/components/PlaybackQueueList.vue`：

1. `onMounted`（约 :501）：
   ```ts
   if (!shouldRestoreInitialScroll) {
     scrollActiveIntoView();
   }
   ```
   当前项在这里被居中（hits：DOM 行 + 0/140/380ms 有界重试；tracks：`index * 80 - (clientHeight - 80)/2`）。
2. `[queueRevision, queueMode]` watcher（`immediate: true`，约 :366）：
   ```ts
   const snapshot = readQueueScroll(lastScrollKey);
   // hits: renderLimit 恢复
   const target = snapshot?.scrollTop ?? 0;
   void nextTick(() => restoreScroll(target));
   ```
   无快照时 `target = 0`，`restoreScroll(0)` 在 **nextTick** 执行，晚于 `onMounted` 的居中，把它覆盖成回顶。

`onMounted → nextTick` 的顺序已由 check 代理用 Vue 自定义 renderer 合成实验确认。

## 修复决策

- 无快照 + `currentIndex >= 0` → 定位当前项（不退化为回顶）。
- 无快照 + `currentIndex = -1` → 回顶 0。
- 有快照 → 恢复快照（hits 同时恢复 `renderLimit`；tracks 只恢复 `scrollTop`）。
- 队列整体替换：有当前项 → 居中；无当前项 → 回顶（用户 2026-11-14 确认；修订 DESIGN 的「整体替换回顶」措辞）。

## 建议实现

1. 在 `apps/desktop/src/renderer/utils/queueScrollMemory.ts`（或同层纯函数）新增：
   ```ts
   type QueueInitialScroll =
     | { kind: 'snapshot'; scrollTop: number; renderLimit: number }
     | { kind: 'center'; index: number }
     | { kind: 'top' };
   export function resolveQueueInitialScroll(input: {
     snapshot: QueueScrollSnapshot | null;
     currentIndex: number;
   }): QueueInitialScroll;
   ```
2. 组件 watcher 改用该决策：
   - `snapshot` → 恢复 `scrollTop`（hits 恢复 `renderLimit`）；
   - `center` → 不调度 `restoreScroll(0)`，让现有 `scrollActiveIntoView`/当前项 watcher 生效（或显式 `nextTick` 调一次，幂等）；
   - `top` → `restoreScroll(0)`。
3. 保留：点击抑制、`currentIndex = -1` 不消费抑制、切页签/关面板快照恢复、0.69.1 虚拟窗口与 200 前缀。
4. 纯函数单测：无快照+index>=0 → center；无快照+index=-1 → top；有快照 → snapshot（含 scrollTop/renderLimit）。
5. 文档：`DESIGN.md` Queue List Scroll Memory、`.agents/skills/project-verify/references/desktop-playback.md`、`change-log/0.69.2.md`、root 与 `apps/desktop/package.json` 0.69.2。

## 验证

- 单测纯函数；`pnpm typecheck && pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、desktop build。
- 实机 CDP：hits 第 100 个「入队播放」首开队列 → 当前行可见/居中；tracks 首开非 0 当前项同理；快照恢复、点击不滚动、200 前缀/虚拟窗口不回归。
