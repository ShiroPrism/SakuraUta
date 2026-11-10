# Implement — 歌词元信息分词与词卡制卡入口

> 执行顺序按依赖排列；每个阶段都有可独立回滚点与验证门。开始前先读 `implement.jsonl` 列出的规范与 ADR。
> 本任务不改索引 schema，不需要重建索引；若后续要跑打包产物/NSIS，先把 `TEMP/TMP` 指到 F:，且不要与测试并发。

## 阶段 0 · 预检

- [ ] `python ./.trellis/scripts/task.py current --source` 指向本任务。
- [ ] 读 `design.md`、`implement.jsonl`，确认 search / playback 上下文边界与 ADR-0034 的暂停规则。
- [ ] `git status` 干净；记录当前版本号（`0.64.3`）作为 change-log 基线。

## 阶段 1 · 数据层（可独立回滚）

- [ ] `main/services/metadataRomaji.ts`：`readPerTokenRomajiByTime` → `readPerTokenDataByTime`，返回 `Record<timeKey, { romajiText?, tokens }>`；SQL 增 `base_form, pos`；保留 `unknown` 过滤；token 的 `romaji` 用 `toRomajiFromKana(reading)`。
- [ ] `main/services/songLibraryService.ts`：`handleLyricsMetadata` 改用新函数，返回 `{ songId, ...metadata, entries: [{...entry, romajiText, tokens}] }`。
- [ ] `main/handlers/mediaHandlers.ts`：`LyricsMetadataResponse` 加 `songId` 与 entry `tokens?: TokenDetail[]`。
- [ ] `renderer/composables/useLyricsMetadata.ts`：`LyricsFileMetadata` 加 `songId`；`LyricsMetadataEntry` 加 `tokens?: TokenDetail[]`。
- [ ] `apps/desktop/tests/metadata-romaji.test.mjs`：更新函数名；新增 tokens 字段、unknown 过滤、无词元行断言。
- [ ] 门禁 G1：
  - [ ] `node node_modules/tsx/dist/cli.mjs --test "apps/desktop/tests/metadata-romaji.test.mjs"`
  - [ ] `pnpm typecheck`
- [ ] 回滚点：本阶段只新增返回字段；撤销函数/类型改动即回到 0.64.3 行为。

## 阶段 2 · 词块组件抽取（可独立回滚）

- [ ] 新增 `components/tokenizer/TokenPillFlow.vue`：迁移词块按钮、`pillClass/surfaceClass/posLabel/pillTitle`、`classifyPos/posHead` 使用；props `tokens`，emit `select(token, event)`，默认插槽。
- [ ] `components/tokenizer/TokenLineFlow.vue`：改用 `TokenPillFlow`；保留行号、空行/无 token、语种徽标。
- [ ] 门禁 G2：
  - [ ] `pnpm check:renderer`
  - [ ] 桌面端打开「分词」调试页，确认词块外观/点击/词性提示与改动前一致。
- [ ] 回滚点：两文件独立于业务；恢复 `TokenLineFlow` 内联标记即可。

## 阶段 3 · 歌词元信息分词模式

- [ ] `renderer/composables/useLyricsDisplay.ts`：新增 `showMetadataTokens` / `toggleMetadataTokens`，并入返回。
- [ ] 传递链：`App.vue`（`lyrics` 投影、NowPlayingOverlay 绑定）→ `useViewBindings` search case → `SearchView` / `NowPlayingOverlay` → `LyricsDisplayPanel` → `LyricsMetadataPanel`。
- [ ] `LyricsMetadataPanel`：
  - [ ] 顶部「显示」组加「分词」chip（disabled + title 规则）。
  - [ ] 行内：`renderTokensFor(entry)` 时用 `TokenPillFlow` 替换原文；「命中」徽标走插槽；罗马音/译文/时间戳/多选/操作条不变。
  - [ ] 词元点击 `stopPropagation` 后 `openWordPopup(token, event, { songId: metadata.songId, lineTime: entry.time })`。
  - [ ] 重新居中 watch 依赖加入 `showMetadataTokens`。
- [ ] 门禁 G3：
  - [ ] `pnpm typecheck`
  - [ ] 搜索页开分词：52 行词元流、多选、复制、定位高亮正常；半宽窗口无溢出。
  - [ ] 无词元/非日语歌曲：chip 置灰、纯文本、无报错。
- [ ] 回滚点：开关默认关；关闭后行为与现状逐字一致。

## 阶段 4 · 词卡弹窗与制卡

- [ ] `renderer/composables/useWordDetailPopup.ts`：加 `origin`、`openWordPopup(token, event, origin?)`、`canCreateCard`、`createCard()`（dismiss → `nextTick` → `onCreateCard`）、options `onCreateCard`；返回新字段。
- [ ] `renderer/components/WordDetailPopup.vue`：
  - [ ] props `canCreateCard?`；emits `create-card`。
  - [ ] 头部右上只留圆形音频图标按钮；「Anki」固定在词性/辞书形 chips 行最右侧（brand、小号）；去掉关闭 X（遮罩/Esc）；加载态保留头部与音频。
  - [ ] 遮罩 `z-[60]`、面板 `z-[70]`；其余定位/高度逻辑不变。
- [ ] `renderer/components/TokenizationPanel.vue`：openWordPopup 传 `{ songId: lineTokens.songId, lineTime: lineTokens.time }`；popup 绑 `can-create-card` / `@create-card`；props 类型同步。
- [ ] `renderer/composables/useTokenization.ts`：options 加 `onCreateCard`；返回 `canCreateCard/createCard`；openWordPopup 类型加 origin。
- [ ] `renderer/composables/useViewBindings.ts` / `App.vue` / `NowPlayingOverlay.vue`：
  - [ ] `useTokenization({ ..., onCreateCard: (target) => openAnkiModal(target) })`；
  - [ ] 提取稳定回调 `beginWordPopup/endWordPopup/abandonWordPopup`（复用 `interlude` 实例、owner `'popup'`），同时供 useTokenization 与两个视图使用；
  - [ ] `NowPlayingOverlay` 绑定补 `canCreateCard/createCard`，透传到 `TokenizationPanel`。
- [ ] 歌词元信息面板弹窗：
  - [ ] `LyricsMetadataPanel` 新增 props `onWordPopupOpen/Close/Dismiss`、`openAnkiModal`；
  - [ ] 面板内创建 `useWordDetailPopup` 并渲染 `WordDetailPopup`；
  - [ ] `watch(metadata.songId)`、`watch(metadata.sourcePath)`、`isActive` 变 false（右栏页签切走）、`selectedEntryTime` 变化（换命中）、`onDeactivated`、`onBeforeUnmount` → `dismissWordPopup()`；
  - [ ] `SearchView` / `NowPlayingOverlay` / `LyricsDisplayPanel` 透传三个回调与 `openAnkiModal`。
- [ ] `WordStatsView` / `TokenizerView`：确认不传 origin、`canCreateCard` 默认 false，无需改动。
- [ ] 门禁 G4：
  - [ ] `TSX_TSCONFIG_PATH=apps/desktop/tsconfig.json pnpm check:playback-interlude`（裸命令在 root tsconfig 下无法解析 `@shared/*`，HEAD 上同样失败）
  - [ ] `pnpm check:renderer`
  - [ ] `pnpm typecheck`
  - [ ] 手动流程：元信息行点词 → 制卡 → 暂停保持 → Anki 预选行 → 关闭仍暂停；分词页签同流程；调试页/词频页无按钮。
- [ ] 回滚点：制卡按钮 `v-if` 条件独立；层级改动只在 `WordDetailPopup`。

## 阶段 5 · 行内操作条

- [ ] `LyricsMetadataPanel.vue`：容器 `opacity-60 group-hover:opacity-100`。
- [ ] 复制按钮改 `h-7 w-7` 图标按钮（Copy/Check），title/aria 与状态文案：`复制此句/已复制/复制失败`。
- [ ] 播放/循环补 `aria-label`（镜像现有 title 状态）。
- [ ] 门禁 G5：
  - [ ] DOM 实测操作条宽度约 100px；三按钮 title/aria 在默认/播放/循环/已复制状态正确。
  - [ ] 双主题、半宽/全宽视觉检查。
- [ ] 回滚点：单文件样式/标记改动，可整段还原。

## 阶段 6 · 文档

- [ ] `CONTEXT.md` 增补「歌词元信息」「分词模式」「词元」「制卡」，保持纯术语（不写实现）。
- [ ] `docs/adr/0034-definition-popup-playback-interlude.md` 末尾追加修订注记（2026-11-09，0.65.0）：制卡 = dismiss、不恢复；其余四条行为约束不变。
- [ ] `change-log/0.65.0.md`：变化 / 验证 / 已知边界；记录“无需重建索引”。
- [ ] 门禁：`pnpm check:agents-budget`（若改了三份 AGENTS；本任务预计不改）。

## 阶段 7 · 全量验证与收尾

- [ ] `pnpm typecheck`
- [ ] `pnpm check:renderer`
- [ ] `pnpm check:app-shell`
- [ ] `pnpm check:architecture`
- [ ] `TSX_TSCONFIG_PATH=apps/desktop/tsconfig.json pnpm check:playback-interlude`（裸命令在 root tsconfig 下无法解析 `@shared/*`，HEAD 上同样失败）
- [ ] `pnpm --filter @okashi/desktop build`
- [ ] 桌面端（dev 或打包产物）手动矩阵：
  - [ ] 搜索 → 选中命中 → 分词开 → 点词 → 制卡 → 暂停保持 → Anki 预选行 → 关闭仍暂停 → 手动恢复。
  - [ ] 播放面板右栏元信息 / 左栏分词页签两条路径。
  - [ ] 词卡 Esc / 遮罩 / X → 恢复播放。
  - [ ] 底栏区域被遮罩覆盖（`elementFromPoint` 实测）。
  - [ ] KeepAlive：开词卡切页再回无残留遮罩。
  - [ ] 旧 Anki 入口（搜索命中行、播放队列卡）不回归。
  - [ ] 原文搜索、非日语/远程曲目降级正常。
- [ ] 代码审查门（trellis-check / 自审）：
  - [ ] 没有第二套释义暂停 / 第二套分词 / 第二套元信息缓存。
  - [ ] `main/handlers` 未落业务规则。
  - [ ] 没有为了测试而保留的临时日志/豁免。
- [ ] 更新 change-log 的验证结果（实际测试条数、门禁结果）。
- [ ] 提交前 `git status` 核对文件集；按仓库 commit 风格分提交：
  1. 数据层 + 测试；
  2. 词块抽取 + 分词模式；
  3. 词卡制卡 + 层级修复；
  4. 操作条 + 文档。
- [ ] 用户确认后提交；不自行 push。

## 验证命令速查

```bash
pnpm typecheck
pnpm check:renderer
pnpm check:app-shell
pnpm check:architecture
TSX_TSCONFIG_PATH=apps/desktop/tsconfig.json pnpm check:playback-interlude
pnpm --filter @okashi/desktop build
node node_modules/tsx/dist/cli.mjs --test "apps/desktop/tests/metadata-romaji.test.mjs"
```
