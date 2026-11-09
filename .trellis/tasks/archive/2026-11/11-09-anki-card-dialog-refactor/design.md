# Design — Anki 制卡弹窗重构

## 1. 边界与模式

- Operate surface：延续既有「安静工作台」视觉，不换视觉世界。只把弹窗接到 DESIGN.md 已登记的 Dialog 形制。
- 单实例：App 继续挂载唯一的 `AnkiCardDialog`；页面通过 `useViewBindings` 的 `openAnkiModal` 触发，不新建每页 host。
- 不改 `useAnki` 公共 API；不改 `AnkiCardPayload` / 提交链路。

## 2. Dialog 原语映射

用 `components/ui/dialog`：

```vue
<Dialog :open="visible" @update:open="handleDialogOpenChange">
  <DialogScrollContent
    class="my-0 flex max-h-[85vh] w-full max-w-[calc(100vw-2rem)] min-h-0 flex-col gap-0 overflow-hidden p-0 sm:max-w-[540px]"
  >
    <DialogHeader class="shrink-0 border-b border-[var(--ok-divider)] px-6 py-4 pr-14 text-left">
      <div class="flex items-baseline gap-3">
        <DialogTitle class="text-2xl font-bold leading-tight text-[var(--ok-text-primary)]">{{ baseForm }}</DialogTitle>
        <span v-if="reading" class="rounded-full bg-[var(--ok-brand-subtle)] px-2.5 py-0.5 text-sm text-[var(--ok-brand-text)]">{{ reading }}</span>
      </div>
      <DialogDescription class="text-xs text-[var(--ok-text-muted)]">选择歌词行作为例句，将制入 Anki 卡片</DialogDescription>
    </DialogHeader>
    <!-- 快速范围 / 列表 / 预览 / footer / feedback 原样保留 -->
  </DialogScrollContent>
</Dialog>
```

- `DialogScrollContent` 已提供：overlay、`data-state` 动画（fade + slide-in-from-bottom-2，200ms `--ok-motion-base`）、28px 关闭按钮、focus trap、Esc / 外部点击、z-50 portal、焦点归还。
- 删除：`<Teleport>`、自建 backdrop、自建 X 按钮、`X` 图标 import、`document.addEventListener('keydown')` 与 `onUnmounted` 清理。
- 关闭路径统一：`@update:open="(open) => { if (!open) handleClose(); }"`。`handleClose` 在 `isSubmitting` 时直接 return；受控 `visible` 不变，弹窗保持打开。
- 内容尺寸：`max-h-[85vh]`，宽度沿用 540px；`p-0 gap-0` 覆盖原语默认 padding/gap；header/list/footer 各自保留 24px 横向内边距。
- 视觉：沿用 DESIGN.md 的 `surface-2` / `border-strong` / 12px 圆角 / 200ms 动效；不新增第二套 dialog 样式。

### 层叠与底栏

- 底栏：`fixed z-50`；`DialogScrollContent` overlay / content：`z-50`，portal 追加在 `body` 末尾。
- 预期：portal 在 DOM 顺序上晚于 App 根节点，同 z 下 overlay 覆盖底栏。验收用 `elementFromPoint(视口中心底部)` 与截图确认。
- 若实测仍被底栏盖住：只在共享原语 `DialogScrollContent` 把 overlay/content 提升到 `z-[60]`（一行，所有 dialog 一致），不 fork 第二套弹窗。记录到 change-log。

## 3. 命中行自动定位

- 列表容器 `lyricListRef`；每行 `:data-line-time="line.time"`。
- 歌词加载完成且 `isLoadingLyrics = false` 后：

```ts
await nextTick();
requestAnimationFrame(() => {
  const container = lyricListRef.value;
  if (!container) return;
  const target = container.querySelector<HTMLElement>(`[data-line-time="${props.hitTime}"]`);
  if (!target) return;
  const containerRect = container.getBoundingClientRect();
  const targetRect = target.getBoundingClientRect();
  const delta = targetRect.top - containerRect.top - (container.clientHeight - targetRect.height) / 2;
  container.scrollTop = Math.max(0, container.scrollTop + delta);
});
```

- 理由：用 rect 差值而非 `offsetTop`，不依赖 `position` / `offsetParent`；`Math.max(0)` 让首行钳位，浏览器自然把末行钳到最大滚动。
- 时机：`loadLyrics()` 结束（`finally` 后）执行；`watch(visible)` 与 `onMounted` 都复用同一 `loadLyrics`。重复打开 = 新组件挂载 + 重载歌词，重新定位。
- 不做平滑滚动：入场动画已经承担运动；滚动定位瞬间完成，避免双动画。

## 4. 抽离与迁移

- 文件：`components/AnkiCardModal.vue` → `components/anki/AnkiCardDialog.vue`。
- 相对 import 全部升一级：
  - `./ui/input` → `../ui/input`
  - `./ui/dialog` → `../ui/dialog`
  - `../types/lyrics.js` → `../../types/lyrics.js`
  - `../utils/apiClient.js` / `lyricLines.js` / `ankiAudioRange.js` → `../../utils/...`
- `App.vue`：import、模板标签、`InstanceType`、ref 名 `ankiModalRef` → `ankiDialogRef`（含 `setFeedback` 调用）。
- `router.ts` 注释中的 `AnkiCardModal` → `AnkiCardDialog`。
- 保持 `visible` / `close` / `submit` props-emit 形状；后续页面继续通过 `openAnkiModal` 打开唯一实例。
- 提交拆分（仓库重命名规则）：
  1. `refactor(desktop): 抽离 AnkiCardDialog 到 feature 目录` — 只 `git mv` + import/引用更新，不改行为。
  2. `fix(desktop): Anki 弹窗复用共享 Dialog 并定位命中行 (0.64.2)` — Dialog 迁移、自动滚动、文档/版本/change-log。

## 5. 可访问性

- `DialogTitle` / `DialogDescription` 提供可访问名称与说明；关闭按钮由原语提供 `sr-only` 文案。
- Reka UI 负责 focus trap、Esc、外部点击、关闭后焦点归还；打开后焦点进入弹窗（验收断言 `document.activeElement` 在 dialog 内）。
- 列表 checkbox 保持原生语义与 label 包裹；Tab / Shift+Tab 顺序在弹窗内循环。
- 提交中关闭被阻止：`handleClose` guard 不变；受控 open 不翻转。

## 6. 验证

- 自动化：`pnpm typecheck`、`pnpm check:architecture`、`pnpm check:renderer`、`pnpm --filter @okashi/desktop build`。
- Electron 实机（1920×1080，dev 桌面壳）：
  - 从搜索命中打开 Anki 弹窗；截图确认底栏被 overlay 覆盖；`getComputedStyle` / `elementFromPoint` 证据。
  - 选择命中句较深的歌曲；测量列表 `scrollTop` 与目标行 rect 中心差 ≤4px。
  - 键盘：Tab 进入弹窗并循环、Esc 关闭、关闭后 `document.activeElement` 回到触发按钮。
  - 外部点击关闭；提交中 Esc / 外部点击不关闭。
- 证据放任务目录（截图不入库）；不执行真实 Anki 提交。
- 本地无 dev 实例时启动 `pnpm dev:desktop`；遵循仓库「改 main 后必须重启」纪律（本任务只改 renderer，仍以实机为准）。
