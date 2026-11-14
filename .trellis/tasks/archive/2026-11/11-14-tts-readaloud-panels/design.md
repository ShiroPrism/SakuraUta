# 技术设计 — TTS 朗读接入元信息面板与分词调试页

## 1. 边界与契约

### 1.1 共享上限常量

`apps/desktop/src/shared/types/tts.ts` 新增：

```ts
export const TTS_MAX_SPEAK_TEXT_LENGTH = 500;
```

`main/handlers/ttsHandlers.ts` 的本地常量改为引用它（行为不变）；renderer 切块使用同一常量。不在 renderer 手写 500。

### 1.2 `useTtsPlayer` 队列 API（模块级单例，不新建播放器）

```ts
export interface TtsSpeechLine {
  text: string;    // 行原文（调用方已保证非空）
  lineKey: string; // 行身份，用于高亮与按钮态
}

speakLines(lines: TtsSpeechLine[], kind: TtsSpeakKind, queueKey: string): Promise<void>
stopQueue(): void            // 停止队列（同 key 再点 / 上下文收走）
```

新增共享状态：

- `activeLineKey: Ref<string>` —— 当前正在合成/播放的**行**（单行朗读时 = `speak()` 的 key）
- `isQueueActive: Ref<boolean>`
- `activeQueueKey: Ref<string>`
- `queueDone: Ref<number>`（已读完段数）、`queueTotal: Ref<number>`

保持兼容：`playingKey` / `synthesizingKey` 仍是**段** key（单行朗读时 = 行 key）；现有 `WordDetailPopup` / `TokenizationPanel` / `TtsSettingsPanel` 不改。

段 key = `${lineKey}#${chunkIndex}`（单行未切块时 `#0`）。

### 1.3 队列状态机

```
idle
 → (speakLines) beginInterlude('tts')
 → synth(i) → play(i) → ended(i)
 → synth(i+1) ... → ended(last) → endInterlude('tts') → idle
```

- **预取**：播放第 i 段时预取第 i+1 段（单槽 `{ segmentKey, blob }`），`AbortController` + 队列世代号守卫；停止/切换时 abort 并清槽。
- **同 queueKey 再点** = 停止；异 queueKey = 立即切换（旧插曲不单独收尾，`beginInterlude` 在插曲中是 no-op，与新一段共用一次暂停）。
- **单行 `speak()`** 先清队列（不额外 endInterlude），复用既有「异 key = 切换」语义。
- **失败**（含 503）：清队列 + `endInterlude`，`engineOffline` 置位（与现状一致）。
- `abandon()` / `clearCurrent()` 同时清队列状态与预取槽。

### 1.4 切块

`splitSpeechText(text)`（模块内纯函数）：

- `text.length <= TTS_MAX_SPEAK_TEXT_LENGTH` → `[text]`
- 否则按上限切片，优先在标点/空白处断开（`、。，．！？!?…` 与空格、换行），避免切在词中间；每片 `trim()` 后非空。
- 切块不改变界面行身份：高亮与进度仍按 `lineKey` / 行计。

## 2. UI 落点

### 2.1 `LyricsMetadataPanel.vue`

- 组件内 `const tts = useTtsPlayer()`（与 `TokenizationPanel` 同模式，不改 props）。
- 行 key：`meta:${metadata.songId}:${buildEntryKey(entry, index)}`。
- 行内按钮组顺序：`播放此句 | 循环此句 ‖ 朗读此句`；分隔线 = `<span class="h-4 w-px bg-[var(--ok-divider)]" />`。
  - 朗读按钮状态：`LoaderCircle`（合成） / `Square`（播放） / `Volume2`（空闲）；`title/aria-label` = 朗读此句 / 停止朗读 / 引擎未连接。
  - 引擎离线禁用；空 `rawText` 禁用。
- 行高亮：朗读活动行（`tts.activeLineKey === key`，且**不是**原曲影子活动行）→ `border-[var(--ok-brand-muted)] bg-[var(--ok-brand-subtle)]`；原文后加文字标记「朗读中」（token 分支与纯文本分支都要）。
- 跟随滚动：复用 `smoothScrollTo` / `cancelSmoothScroll` 与 `hasManualScrollIntent`；新增 `data-read-entry="true"` + `scheduleCenterReadEntry()`（nextTick + 140/380ms 重试，与定位逻辑同纪律）；队列开始时重置手动滚动意图。
- 多选工具栏：`播放所选 | 循环所选 ‖ 朗读所选 | 复制所选`；`朗读所选` 播放中显示 `停止朗读`；`disabled = 选中为空`。
  - 队列内容：按 `metadata.entries` 时间顺序过滤选中行且 `rawText.trim()` 非空；`queueKey = queue:meta:${songId}`。
- 生命周期：`onMounted` → `refreshEngineState()`；`onUnmounted` → 停掉自己发起的单行/队列；`watch(() => props.isActive)` 变 false → 若持有朗读则 `tts.abandon()`（上下文收走，不恢复）。

### 2.2 `TokenLineFlow.vue` + `TokenizerView.vue`

- `TokenLineFlow` 新增 props：`readState: 'idle' | 'synthesizing' | 'playing'`、`isReadActive: boolean`；emit `speak`。
  - 行尾（语种标签之前）放朗读按钮；图标/禁用/title 与元信息一致。
  - `isReadActive` → 行容器 `bg-[var(--ok-brand-subtle)]` + 文字标记「朗读中」。
- `TokenizerView`：
  - `const tts = useTtsPlayer()`；`queueKey = 'queue:tokenizer'`。
  - 行 key：`tok:${lineIndex}:${text}`（文本变化即换 key，避免旧播放态残留）。
  - `readableLines = displayLines.filter(line => line.text.trim().length > 0)`。
  - 工具行（`分词流 / 词表` 右侧、`隐藏符号` 之前或之后）放「朗读全文」；播放中 = `停止朗读（queueDone/queueTotal）`；`disabled = !result || readableLines.length === 0 || engineOffline`。
  - `speakAll()` → `tts.speakLines(readableLines.map(...), 'line', queueKey)`；再次点击 → `tts.stopQueue()`。
  - 跟随滚动：在 `flowScrollRef` 容器上监听 `wheel / pointerdown / touchstart` 置手动意图；watch `tts.activeLineKey` → 若属于本页且未手动滚动，把 `[data-read-active="true"]` 行滚到可视区（`block: 'nearest'` 风格，复用 `smoothScrollTo`）。
  - 生命周期：`onMounted/onActivated` → `refreshEngineState()`；`onDeactivated`（KeepAlive）→ 若持有本页朗读则 `tts.abandon()`。
  - 词表 tab 不显示行朗读按钮；「朗读全文」在工具行始终可见（对象是结果行，不依赖当前视图）。

## 3. 取舍与风险

| 决策 | 代价 / 风险 |
| --- | --- |
| 逐句队列 + 预取深度 1 | 首段仍需一次合成等待（热态 ~1.7s）；预取失败退化为逐段等待，不阻断 |
| 500 字切块按标点优先 | 切点处韵律略断；换来不丢内容、不改后端 |
| 朗读队列状态放模块单例 | 与现有单例同构；页面重建后不恢复（符合「停止即清空」） |
| 不改后端 | 不触发索引 / schema / 重建 |

## 4. 回滚

纯 renderer + 一处共享常量引用，无数据迁移；回滚 = 还原提交。后端仅常量来源调整，行为等价。
