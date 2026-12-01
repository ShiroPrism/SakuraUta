# 实施清单

1. 创建并激活 Trellis 任务 `12-01-paragraph-tokenization-view`。
2. 编写 `docs/adr/0081-paragraph-tokenization-and-gsap-flight-motion.md`，更新 `CONTEXT.md` 与 `DESIGN.md`。
3. 在 `apps/desktop` 安装 `gsap`（`-D`）。
4. 更新 `App.vue` 语义令牌 `--ok-pos-solid-fg` 与 `utils/tokenDisplay.ts` 静态类映射，新建 `utils/paragraphTokenization.ts`。
5. 在 `useLyricsDisplay.ts`、`useUiPreferences.ts` 与 `App.vue` 接入 `showParagraphTokenTranslation` / `showParagraphTokenRomaji`。
6. 在 `utils/grammarPanel.ts`、`GrammarBlockDetailPanel.vue` 与 `GrammarSidecarPanel.vue` 暴露详情上下文、单句试听与 `hideSource` / `sourceVisuallyHidden` 支持。
7. 新建 `ParagraphTokenizationView.vue` 并升级 `TokenizationPanel.vue` 顶部工具条、视图分支与弹窗绑定。
8. 新建 `useParagraphFlightTransition.ts` 并在 `NowPlayingOverlay.vue` 完成跨栏编排与中断保护接线。
9. 新增 `apps/desktop/tests/paragraph-tokenization.test.mjs`，运行测试、类型检查、架构门禁与桌面构建验证。
