# 实施与验证

## 实施顺序

1. 复核用户批准的 PRD，确认此任务已激活。用不可变的歌词样例覆盖截图示例、混语、标点空白、多行译文及空结果。按 trellis-before-dev、impeccable craft floor 与 project-verify 加载上下文。
2. 提取共享词元流，确保单行与段落复用片段和着色。通过现有词典弹窗完成查词，用词元状态标记触发位置。
3. 接入单行布局、句级重播与朗读。单行与段落句尾按段落底栏的规范使用同一静态尺寸契约，动作固定按「重播」「朗读」排列，两个动作使用前置 Lucide 图标与文字，状态变体同时反映在图标与可见文案，完整语义保留在 `title` / `aria-label`。单行重播范围只认歌曲与展示行，跨栏退场期间活动页签变化不得提前移除按钮。去掉原句卡和废弃偏好。检查 en、ja、zh、ko 的能力显示以及混语行中的词级语言。覆盖仅跟随播放、点词暂停、主动关闭恢复、旧响应、制卡出处及离开时清理。
4. 将段落布局调整为底锚译文，当前句底栏恢复无图标「当前句」文字指示并继续保留行容器的 `aria-current`，随后固定按「重播」「朗读」排列带状态图标的动作。重播空闲为 `RotateCcw` +「重播」、等待或播放为 `Square` +「停止」；朗读空闲为 `Volume2` +「朗读」、合成中为 `LoaderCircle animate-spin` +「朗读」且不显示「朗读中…」、播放中为 `Square` +「停止」。左栏行重播使用 `paragraph-token-line:${songId}:${lineId}` 自有 key 与展示行句尾边界，经活动/在途 key 回写停止态，不得复用右栏 `grammar-block:` 所有权。删除侧排测宽及其仅服务旧版布局的工具与断言。完成局部显隐过渡、居中和减少动态效果。联测开关连点、自动滚动和手动滚动、弹窗、跨栏切换、切歌、切段、关面板。
5. 更新 CONTEXT.md、DESIGN.md 和适用的验证契约，按仓库发布约定记录 change-log。在代码与文档一并审查后验证交付。

## 命令与实机验收

- 局部门禁：pnpm --filter @okashi/desktop typecheck、pnpm check:architecture、pnpm check:playback-interlude。
- 受影响回归：pnpm exec tsx --tsconfig apps/desktop/tsconfig.json --test apps/desktop/tests/paragraph-tokenization.test.mjs apps/desktop/tests/tokenization-sync.test.mjs apps/desktop/tests/tokenization-visible-state.test.mjs apps/desktop/tests/mixed-token-word-card.test.mjs apps/desktop/tests/anki-settings-note-type.test.mjs。
- 阶段收尾运行 pnpm check:renderer、pnpm --filter @okashi/desktop build，以及仓库要求的全量门禁与测试。使用实际命令输出记录通过、失败或受阻。
- 通过 pnpm dev:desktop 在 Electron 桌面壳验收。用临时夹具检查明暗主题、常规与窄窗口、滚动视口中部与首尾、长译文、缺词典、键盘切换及减少动态效果。覆盖播放换句、单行主动查词和关窗恢复、TTS 仍能正常暂停与恢复、Anki 选句身份正确、段落点击弹窗与关窗恢复。
- 比较显隐前、中、后三帧，确认真实行高过渡及右侧动作对齐。快速开关与跨视图切换结束后，验证无残留飞行替身、截断和滚动偏移。对音乐和字幕可用场景使用同一入口复核。

## 兼容与回退检查

重点审阅 TokenizationPanel.vue、ParagraphTokenizationView.vue、WordDetailPopup.vue、useWordDetailPopup.ts、useTokenization.ts、useUiPreferences.ts 与 useParagraphFlightTransition.ts 的边界。角色、查询代次、制卡出处和播放暂停回调是回归重点。回退界面改动时保留既有偏好载入能力，数据库与索引无需迁移。
