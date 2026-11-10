# Design — 歌词元信息分词与词卡制卡入口

## 1. 目标与不变量

- 歌词元信息面板（`LyricsMetadataPanel`）增加可选的「分词」呈现；词元点击复用现有 `WordDetailPopup`；弹窗内制卡复用现有 `AnkiCardDialog` 单实例。
- 搜索上下文与播放上下文仍互不驱动（ADR-0023）：词元数据按歌曲归属，静态、不读播放进度。
- 词元只认索引口径（ADR-0010 / ADR-0033）：读 `lyric_tokens`，不在 renderer 实时分词；句级罗马音仍走 `buildPerTokenRomajiText`。
- 释义暂停只有一套实现（ADR-0034）：复用 `usePlaybackInterlude` 与 owner `'popup'`，不新增暂停机制。
- 不改索引 schema、不新增 HTTP 路由、不需要重建索引。

## 2. 数据层

### 2.1 服务端读取（`main/services/metadataRomaji.ts`）

现有 `readPerTokenRomajiByTime(db, songId)` 已经整首读取 `lyric_tokens` 生成句级罗马音。把它扩展为同时返回词元，避免第二次查询：

```ts
export interface PerTokenLineData {
  romajiText?: string;
  tokens: TokenDetail[];
}

export function readPerTokenDataByTime(db: Database.Database, songId: string): Record<string, PerTokenLineData>;
```

- SQL 仍用 `SONG_LINES_SQL` 取歌曲行，再按 `lyric_id IN (...)` 批量取词元；新增 `base_form, pos` 两列，保留 `(pos IS NULL OR pos != 'unknown')` 过滤与 `ORDER BY lyric_id, token_index`。
- 每个词元映射为 `TokenDetail`：`surface`、`base = base_form`、`reading?`、`pos?`、`romaji = reading ? toRomajiFromKana(reading) : undefined`；`lang` 不填（入库数据不带）。
- 句级罗马音仍用 `buildPerTokenRomajiText` 对 `{surface, reading}` 序列生成；没有词元的行不产生条目（维持既有行为）。
- 返回键统一为 `Number(row.time).toFixed(3)`，与现有元信息 `entry.time.toFixed(3)` 对齐。
- 旧函数名删除并更新唯一调用方与测试，不保留兼容包装。

### 2.2 响应与类型

- `main/services/songLibraryService.ts` 的 `handleLyricsMetadata`：
  - 用 `readPerTokenDataByTime` 替换 `readPerTokenRomajiByTime`；
  - 返回 `{ songId, ...metadata, entries: metadata.entries.map((entry) => ({ ...entry, romajiText: data[key]?.romajiText, tokens: data[key]?.tokens })) }`。
- `main/handlers/mediaHandlers.ts` 的 `LyricsMetadataResponse`：
  - 顶层新增 `songId: string`；
  - entry 新增 `tokens?: TokenDetail[]`（从 `@shared/types/tokenization.js` 引入类型）。
- `renderer/composables/useLyricsMetadata.ts` 的 `LyricsFileMetadata` / `LyricsMetadataEntry` 同步新增 `songId` 与 `tokens?: TokenDetail[]`。
- 响应新增字段均为追加式；Anki 弹窗等既有消费方不感知即可继续工作。
- 远程曲目 / 未建索引：`lyric_tokens` 为空 → `tokens` 为 `undefined`，面板按纯文本降级；不报错。

### 2.3 为什么不用新路由

`handleLyricsMetadata` 本来就在同一次请求里打开索引库读整首 `lyric_tokens` 算罗马音；扩列返回词元是同一份读取。新增 `/api/song-line-tokens` 会多一条路由、一套缓存与一次往返，不带来数据口径收益。

## 3. 分词 UI

### 3.1 开关归属

- `renderer/composables/useLyricsDisplay.ts` 新增 `showMetadataTokens = ref(false)` 与 `toggleMetadataTokens`，与 `showMetadataTranslation` 同处返回。
- 传递链与现有三个显示开关一致：
  - `App.vue` 的 `lyrics` 投影；
  - `useViewBindings` 的 search case；
  - `NowPlayingOverlay` props → `LyricsDisplayPanel` props → `LyricsMetadataPanel` props。
- 开关是 App 级共享、会话内状态：Q8 选择的是「与翻译/罗马音/时间轴一样 App 级共享」，未选择持久化；现有三个 metadata 开关另由 `useUiPreferences` 持久化，本开关本次不新增持久化字段（重启回到关闭），已写入 change-log 边界。

### 3.2 面板渲染

- `LyricsMetadataPanel` 顶部「显示」组在「时间轴」后新增「分词」chip：
  - 激活样式复用现有 chip；
  - `disabled` 条件：`!metadataHasTokens`；
  - title：有词元时 `按词元显示原文，点击词元查词典`；无词元时 `当前歌曲没有可用的分词结果（非日语或未建索引）`。
- `metadataHasTokens = metadata.entries.some((entry) => entry.tokens?.length)`。
- 行内渲染：
  - `renderTokensFor(entry) = props.showMetadataTokens && entry.tokens?.length > 0`；
  - 为真时用 `<TokenPillFlow :tokens="entry.tokens" @select="openTokenPopup(entry, token, event)">` 替换原文 `<p>`；「命中」徽标通过默认插槽作为词元流末尾项；
  - 为假时保留现有纯文本 `<p>` 与徽标；
  - 罗马音/译文行、时间戳、多选复选框、行内操作条不变。
- 点击词元：`event.stopPropagation()` 后调用 `openWordPopup(token, event, { songId: props.metadata.songId, lineTime: entry.time })`，避免触发行多选。
- 复制逻辑不变：`buildSingleEntryText` / `buildCopyText` 始终复制原文，不复制词元。

### 3.3 词块组件复用

- 从 `components/tokenizer/TokenLineFlow.vue` 抽出词块行 `components/tokenizer/TokenPillFlow.vue`：
  - props：`tokens: TokenDetail[]`；
  - emits：`select(token, event)`；
  - 默认插槽：追加在词流末尾（供「命中」徽标使用）；
  - 迁移 `surfaceClass` / `posLabel` / `pillTitle` 与 `classifyPos` / `posHead` 的使用；
  - 根节点：`flex flex-wrap items-end gap-1.5`。
- 词块视觉：统一 `surface-2` 底、6px 圆角、无边框；hover `surface-3`；键盘焦点 2px brand outline（offset 1px）。词性只用词形文字色三档（content/particle/other），不用背景或边框分档。
- 歌词阅读面（scroller）改为 `--ok-surface-1` 纸面，顶部工具条仍 `surface-2`；元信息面板与侧栏分词页共用同一平铺词块，播放面板左栏大词卡不动。
- `TokenLineFlow` 保留行号、空行/无 token 状态与语种徽标，内部改用 `TokenPillFlow`；行为不变，词块视觉按统一规则平铺。
- 歌词元信息面板直接使用 `TokenPillFlow`，不引入行号/语种徽标。

### 3.4 定位与滚动

- `LyricsMetadataPanel` 的重新居中 watch 依赖加入 `showMetadataTokens`：开关切换会改变行高，需要重新核对定位条目位置。
- 分词模式不改变 `useScrollRestore` 的滚动恢复语义。

## 4. 词卡弹窗与制卡

### 4.1 `useWordDetailPopup` 扩展

新增类型与状态：

```ts
export interface WordPopupOrigin {
  songId: string;
  lineTime: number;
}

interface UseWordDetailPopupOptions {
  // ...既有 onBeforeOpen / onAfterClose / onAfterDismiss
  onCreateCard?: (target: AnkiModalTarget) => void;
}
```

- `origin = ref<WordPopupOrigin | null>(null)`；`openWordPopup(token, event, origin?)` 每次打开都写入 `origin ?? null`（换词时也更新 origin）。
- `resetPopupState` 清空 origin。
- `canCreateCard = computed(() => !!origin.value && !!selectedToken.value && !!options.onCreateCard)`。
- `createCard()`：

```ts
const token = selectedToken.value;
const currentOrigin = origin.value;
if (!token || !currentOrigin || !options.onCreateCard) return;
const target = {
  baseForm: token.base,
  reading: token.reading ?? '',
  songId: currentOrigin.songId,
  hitTime: currentOrigin.lineTime
};
dismissWordPopup();        // abandon 释义暂停：不恢复播放
await nextTick();          // 先卸载词卡，再开 Anki 弹窗，避免层级互压
options.onCreateCard(target);
```

- 返回值追加 `canCreateCard` / `createCard`。
- 用户主动关闭（X / Esc / 遮罩）仍走 `closeWordPopup` → `onAfterClose` → 恢复；只有制卡走 dismiss（ADR-0034 追加路径）。

### 4.2 `WordDetailPopup` 扩展

- props 追加 `canCreateCard?: boolean`；emits 追加 `create-card: []`。
- 弹窗头部：词形/读音居左（`min-w-0 flex-1`），右上只保留圆形音频图标按钮（TTS，无文字标签；状态图标沿用 LoaderCircle/Square/Volume2）；
- 词性 / 辞书形 chips 在头部下方一行；
- Anki：词性/辞书形 chips 行最右侧的小号 brand 主按钮（Layers + 「Anki」），`v-if="canCreateCard"`，不受词典结果有无影响；title / aria-label：`用这个单词和当前歌词行制卡`；
- 无右上角关闭 X：点击遮罩或 Esc 关闭；
- 加载期间头部、音频与 chips 保持可见，只有正文显示加载态。
- 词性 / 辞书形 chips 在头部下方一行。
- 层级：遮罩 `z-40 → z-[60]`，面板 `z-50 → z-[70]`；`max-h-[70vh]` 与坐标钳制不变。底栏 `z-50` 从此被遮罩覆盖。

### 4.3 两处调用面的上下文

| 打开位置 | 实例 | origin | 制卡按钮 |
| --- | --- | --- | --- |
| 歌词元信息行 | 面板自己创建 `useWordDetailPopup`（回调由 App 传入） | `metadata.songId + entry.time` | 显示 |
| 全屏面板「分词」页签 | `useTokenization` 内的实例 | `lineTokens.songId + lineTokens.time` | 显示 |
| 分词调试页 / 词频统计页 | 各自实例 | 无 | 隐藏 |

- `TokenizationPanel` 的 `openWordPopup` 调用点补 origin；`useTokenization` options 新增 `onCreateCard`，由 `App.vue` 传入 `(target) => openAnkiModal(target)`。
- `App.vue` 的 `NowPlayingOverlay` 绑定补 `canCreateCard` / `createCard`（来自 `tokenization` 返回），`NowPlayingOverlay` → `TokenizationPanel` props 同步。
- `WordStatsView` / `TokenizerView` 的 `WordDetailPopup` 不传 origin，`canCreateCard` 默认 false，无需改动。

### 4.4 歌词元信息面板的弹窗接线

- `LyricsMetadataPanel` 新增 props：
  - `onWordPopupOpen: () => void`
  - `onWordPopupClose: () => void`
  - `onWordPopupDismiss: () => void`
  - `openAnkiModal: (target: AnkiModalTarget) => void`
- 面板内创建自己的 `useWordDetailPopup`，把上述回调接到 `onBeforeOpen` / `onAfterClose` / `onAfterDismiss` / `onCreateCard`。
- 面板内渲染 `<WordDetailPopup v-if="isWordPopupVisible" ... :can-create-card="canCreateCard" @close="closeWordPopup" @create-card="createCard" />`。
- 上下文收走时 `dismissWordPopup()`（不恢复）：
  - `watch(() => props.metadata?.songId)`、`watch(() => props.metadata?.sourcePath)` 变化；
  - `isActive` 变 false（右栏从「歌词元信息」切到滚动歌词 / 段落解析，`v-show` 不卸载）；
  - `selectedEntryTime` 变化（同一首歌换命中，词卡 origin 不再指向当前句）；
  - `onDeactivated`（SearchView 被 KeepAlive 缓存，路由离开时必须收走挂在 body 的弹窗）；
  - `onBeforeUnmount`（播放面板卸载）。
- 播放入口不接受“面板内自己暂停”：三个回调由 App 从 `interlude` 实例派生并下发，保证与分词页签同一条释义暂停。

## 5. 暂停与层级

- owner 继续使用 `'popup'`：元信息弹窗与分词页签弹窗同属一条释义暂停；两者都带全屏遮罩，实际使用中互斥。
- App 内提取稳定回调，供 `useTokenization` 与两个视图共用：

```ts
const beginWordPopup = () => interlude.beginInterlude('popup');
const endWordPopup = () => interlude.endInterlude('popup');
const abandonWordPopup = () => interlude.abandonInterlude('popup');
```

- 制卡路径：`dismissWordPopup()` → `await nextTick()` → `openAnkiModal()`；Anki 弹窗自身保持既有“不暂停、不恢复”行为。
- 层级变更只发生在 `WordDetailPopup`，不调整底栏与全屏面板的 z 层。

## 6. 行内操作条

- `LyricsMetadataPanel.vue` 行操作容器：`opacity-0 group-hover:opacity-100` → `opacity-60 group-hover:opacity-100`；保留 `ml-2 flex flex-shrink-0 items-center gap-1`。
- 复制按钮从 `h-7 px-2` 文字按钮改为 `h-7 w-7` 图标按钮：
  - 常态 `Copy` 图标；`perLineCopyLabel[key] === '已复制'` 时显示 `Check`；
  - title / aria-label 取 `perLineCopyLabel[key] ?? '复制此句'`；
  - 复制成功 / 失败 / 复位文案改为 `已复制` / `复制失败` / `复制此句`（只影响该按钮）。
- 播放/循环按钮保留现有图标与激活态，补 `:aria-label` 镜像现有 `:title`；状态文案保持 `播放此句/停止播放`、`循环此句/停止循环`。
- 预计宽度：`3 × 28 + 2 × 4 + 8 = 100px`（原约 130px）。
- 操作条在分词模式下仍保留，词元流可换行到操作条左侧。

## 7. 边界与兼容

- **无词元**：整首无词元 → 开关置灰；单行无词元 → 该行纯文本。
- **远程曲目**：元信息可用但词元可能为空；不报错。
- **多选**：词元点击 stopPropagation；行点击仍只切换多选。
- **复制**：分词模式复制原文；`buildCopyText` 不含 token。
- **KeepAlive**：SearchView 切走时元信息弹窗必须 dismiss，否则 teleport 到 body 的弹窗会挂在新视图上。
- **换歌/换命中**：元信息 songId/sourcePath 变化时 dismiss；被暂停的播放不自动恢复（上下文收走语义）。
- **Anki 弹窗**：`/api/lyrics-metadata` 多返回的 tokens 不被使用；卡片契约不变。
- **旧入口**：搜索命中行 / 播放队列卡的 Anki 按钮不动。

## 8. 备选与取舍

| 方案 | 取舍 |
| --- | --- |
| 新增 `/api/song-line-tokens` 批量接口 | 更瘦的元信息响应，但多一条路由/缓存/往返；现有服务已整首读词元，扩展读取更小 |
| 逐行 `/api/line-tokens` 懒加载 | 整首 52 行会有几十次请求；面板没有虚拟化，收益低 |
| 面板本地 `useWordDetailPopup` 无插曲回调 | 会出现“元信息点词不暂停、分词页点词暂停”的第二套行为，违反 ADR-0034 |
| 每行都放 Anki 按钮 | 无词源（歌词行没有 tokens），且加重行宽；词卡弹窗才是“词 + 例句”的语义入口 |
| 操作条改绝对定位覆盖 | 分词模式下会挡住右侧词元的点击，不可用 |
| 操作条移除行内复制 | 能省 60px，但丢失单行复制；Q7 选择保留全部动作 |

## 9. 验证设计

- **单测**：扩展 `apps/desktop/tests/metadata-romaji.test.mjs`：
  - `readPerTokenDataByTime` 返回逐行 `romajiText` 与 `tokens`；
  - token 字段（surface/base/reading/pos/romaji）正确；
  - `unknown` 残渣被过滤；
  - 无词元行不产生条目。
- **门禁**：`pnpm typecheck`、`pnpm check:renderer`、`pnpm check:architecture`、`TSX_TSCONFIG_PATH=apps/desktop/tsconfig.json pnpm check:playback-interlude`（裸命令在 root tsconfig 下无法解析 `@shared/*`，属既有 harness 限制）、`pnpm --filter @okashi/desktop build`。
- **DOM/计算样式**（按 memory：截图不可信）：
  - 行操作条实测宽约 100px（三按钮 + gap + margin）；
  - 分词模式在搜索页半宽与播放全宽下词块不溢出、不异常换行；
  - 词卡遮罩覆盖 84px 底栏：底栏中心 `elementFromPoint` 命中遮罩；
  - 双主题（亮/暗）各测一次。
- **手动流程**：
  1. 搜索 → 选中命中 → 右栏开分词 → 点词 → 词卡 → 制卡 → 音乐暂停 → Anki 弹窗预选该行 → 关闭 → 仍暂停 → 手动恢复。
  2. 播放面板右栏「歌词元信息」重复上述流程；左栏「分词」页签点词 → 制卡。
  3. 分词调试页 / 词频页点词 → 无制卡按钮。
  4. 搜索命中行 / 播放队列卡 Anki 按钮 → 原行为。
  5. 词卡 Esc / 点遮罩 / X → 恢复被暂停的播放。
  6. KeepAlive：开词卡后切到歌曲页再回 → 词卡已关闭、无残留遮罩。
- **项目验证 skill**：`desktop-tokenizer.md`、`desktop-anki.md`、`desktop-playback.md`、`ui-components.md`。

## 10. 文件清单

**main**

- `apps/desktop/src/main/services/metadataRomaji.ts`
- `apps/desktop/src/main/services/songLibraryService.ts`
- `apps/desktop/src/main/handlers/mediaHandlers.ts`

**renderer**

- `apps/desktop/src/renderer/composables/useLyricsMetadata.ts`
- `apps/desktop/src/renderer/composables/useLyricsDisplay.ts`
- `apps/desktop/src/renderer/composables/useWordDetailPopup.ts`
- `apps/desktop/src/renderer/composables/useTokenization.ts`
- `apps/desktop/src/renderer/composables/useViewBindings.ts`
- `apps/desktop/src/renderer/App.vue`
- `apps/desktop/src/renderer/views/SearchView.vue`
- `apps/desktop/src/renderer/components/NowPlayingOverlay.vue`
- `apps/desktop/src/renderer/components/LyricsDisplayPanel.vue`
- `apps/desktop/src/renderer/components/LyricsMetadataPanel.vue`
- `apps/desktop/src/renderer/components/TokenizationPanel.vue`
- `apps/desktop/src/renderer/components/WordDetailPopup.vue`
- `apps/desktop/src/renderer/components/tokenizer/TokenLineFlow.vue`
- `apps/desktop/src/renderer/components/tokenizer/TokenPillFlow.vue`（新增）

**tests / docs**

- `apps/desktop/tests/metadata-romaji.test.mjs`
- `CONTEXT.md`
- `docs/adr/0034-definition-popup-playback-interlude.md`（修订注记）
- `change-log/0.65.0.md`
