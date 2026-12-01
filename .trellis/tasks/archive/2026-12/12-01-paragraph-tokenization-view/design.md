# 技术设计：段落分词视图与跨栏飞行动画

## 架构与数据流

1. **右栏上下文上浮**：
   - `utils/grammarPanel.ts` 抽出纯函数 `resolveGrammarDetailCurrentLineId`，供 `GrammarBlockDetailPanel.vue` 与 `GrammarSidecarPanel.vue` 共用（避免第二份当前句推导真相）。
   - `GrammarSidecarPanel.vue` 通过 `detail-context-change` 向 `NowPlayingOverlay.vue` 发出 `ActiveGrammarDetailContext | null`（含 `block`、`currentLineId`、`previewDisabled`、`previewingLineId`），并 `defineExpose({ playLine })` 复用现有行级试听逻辑。
2. **段落视图数据构造（`utils/paragraphTokenization.ts`）**：
   - `buildParagraphTokenLines(block, metadataEntries, currentLineId)` 将当前段的 `sourceLines` 与 `lyricsMetadata.entries` 对齐（时间 ±0.05s + 归一化正文匹配优先），生成 `ParagraphTokenLine[]`。
   - `buildParagraphTokenSegments(rawText, tokens, lineKeyPrefix)` 按游标对齐原文与入库词元，标点/空白/不可显示 token 保留为 `{ kind: 'text', text }` 并合并相邻纯文本段；中韩语种（`ko` / `zh`）或无词元行整句降级为纯文本段。
   - `shouldShowTokenFurigana(token, furiganaEnabled)` 仅对含汉字且有 `reading` 的词元返回 `true`。
   - `resolveEffectiveTokenizationView({ requestedView, isGrammarDetailActive, leftTab })` 计算最终 `effectiveView` 与 `hideGrammarSource`：左栏切到 `queue` 时保留 `requestedView` 记忆，同时输出 `effectiveView: 'line'` 与 `hideGrammarSource: false`。
3. **偏好持久化**：
   - `useLyricsDisplay.ts` 与 `useUiPreferences.ts` 新增 `showParagraphTokenTranslation`（默认 `true`）与 `showParagraphTokenRomaji`（默认 `false`），与现有 `showMetadata*` / `showLyric*` 开关完全独立、非互斥。
4. **主题与样式**：
   - `App.vue` 在 `:root`（`#111113`）与 `[data-theme='light']`（`#ffffff`）增加 `--ok-pos-solid-fg`。
   - `utils/tokenDisplay.ts` 新增静态类映射 `posCategoryBarClass`、`posCategorySolidChipClass`、`posCategoryActiveSurfaceClass`，避免 Tailwind v4 动态类名拼接漏扫。
   - `GrammarBlockDetailPanel.vue` 保留既有 `.grammar-reading-grid` 与 `@container (min-width: 640px)` 规则，新增 `.grammar-reading-grid--meaning-only` 覆盖单列宽度与去除左分隔线；`原文` 区块使用 `v-show="!hideSource"` 维持 DOM 结构与既有正则测试兼容。
5. **GSAP 跨栏飞行编排（`composables/useParagraphFlightTransition.ts`）**：
   - 依赖 `gsap`（`@okashi/desktop` `devDependencies`）。
   - 在 `NowPlayingOverlay` 根节点内挂载 `fixed inset-0 z-50 pointer-events-none` 飞行层。
   - 仅选取完全/部分落在各自滚动容器可见区内的句子进行坐标测量与克隆飞行，视口外句子直接落位。
   - 任意打断（快速切回、切页签、切段、关面板、卸载）立即 `kill()` timeline、清空飞行层 DOM 并 `clearProps`，复位隐藏标记。
   - `prefers-reduced-motion: reduce` 时跳过时间轴直接提交目标视图。

## 回滚形态

所有新增逻辑集中在渲染层独立工具、composable 与 `ParagraphTokenizationView.vue`，未改动后端/主进程/包接口；回退时只需还原对应渲染层文件与 `package.json` 中的 `gsap` 依赖即可。
