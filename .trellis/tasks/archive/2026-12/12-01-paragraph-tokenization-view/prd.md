# 段落分词视图与跨栏飞行动画

## 背景与目标

在全屏播放面板（`NowPlayingOverlay`）左栏「分词」页签中新增「单行 / 段落」视图切换功能，与右栏「段落解析 · 详情」（`GrammarBlockDetailPanel`）深度联动：

1. 当右栏处于「段落解析 · 详情」时，左栏顶部工具条提供「单行 | 段落」切换器，允许用户切换到「段落分词视图」。
2. 切换到段落分词视图时，右栏「原文」区块隐藏，「整段意思」自动扩展至全宽以提升阅读空间。
3. 段落分词视图按句展示完整段落歌词，词元采用行内横排样式（含汉字整词注音、词性色细横线、首段短词性胶囊，以及悬停/打开词典时的浅底 + 加粗横线 + 实心胶囊强调）；标点符号保留为句内纯文本；所有有效词元可点击打开词典弹窗（支持插曲式暂停、TTS 与 Anki 制卡）。
4. 段落分词视图支持独立且持久化的「翻译」（默认开）与「罗马音」（默认关）显示开关（两者可同时开启），注音跟随全局 `furiganaEnabled` 开关；每行保留「当前句」标记及轻量原曲单句试听按钮。
5. 引入 `gsap` 编排左栏与右栏之间的三段式跨栏飞行动画（单行 → 段落：单行分词淡出 → 右侧可见原文句按精确坐标飞入左侧段落行坐标、同时「整段意思」扩宽 → 交叉淡入真实词块；段落 → 单行：镜像飞回），支持快速打断清理、`prefers-reduced-motion: reduce` 瞬切以及横屏/竖屏上下布局。

## 范围与边界

- 作用域：`apps/desktop` 渲染层（`NowPlayingOverlay`、`TokenizationPanel`、`ParagraphTokenizationView`、`GrammarSidecarPanel`、`GrammarBlockDetailPanel`、`useLyricsDisplay`、`useUiPreferences`、`useParagraphFlightTransition`、`tokenDisplay`、`paragraphTokenization`、`App.vue`）及相关文档（`CONTEXT.md`、`DESIGN.md`、`docs/adr/0081-*`）与单测。
- 非目标：不改动后端 API、SQLite schema、分词器或词典资产；不新增任何 IPC 原生面成员。
- 强耦合约束（Q1 / Q9）：
  - 仅当右栏处于「段落解析 · 详情」时才允许进入段落分词视图；切回概览列表、切换右栏到「滚动歌词 / 歌词元信息」或切到无 `.suta` 曲目时自动退回「单行」。
  - 在段落分词视图下将左栏切至「播放队列」时，右栏「原文」立即恢复；再次切回左栏「分词」时自动恢复段落视图（直接就位，不重播飞行动画）。
  - 退出详情再重新打开详情时默认回到「单行」。
  - 在段落详情内切段（上一段 / 下一段 / 播放自动跟随）时保持「段落」视图并直接更新段落内容（不做飞行动画）。

## 验收标准

- [ ] 仅在右栏处于「段落解析 · 详情」时显示「单行 | 段落」切换；非详情态保持原有居中「隐藏原句 / 查看原句」控件。
- [ ] 段落分词视图中，词元样式符合图 2 与 `DESIGN.md` 规范：汉字词整词注音（受 `furiganaEnabled` 控制）、`--ok-pos-*` 细横线、`posHead` 胶囊、悬停/选中实心胶囊 + `--ok-pos-solid-fg` 对比度文字。
- [ ] 点击段落词元弹出 `WordDetailPopup`（带 `songId` 与该句 `line.time` 支持制卡），弹窗打开期间该词元维持激活强调态。
- [ ] 段落内每句「翻译」（默认开）与「罗马音」（默认关）独立开关生效并写入 `localStorage`；每句提供原曲单句试听按钮与 `当前句` 状态标记。
- [ ] 段落视图下右栏「原文」隐藏且「整段意思」铺满 100% 宽度；切回单行或切左栏至「播放队列」时「原文」恢复。
- [ ] `gsap` 仅对视口内可见行执行精确坐标跨栏飞行动画，支持中途打断清理与 `prefers-reduced-motion: reduce` 瞬切。
- [ ] `CONTEXT.md`、`DESIGN.md` 与 `docs/adr/0081-paragraph-tokenization-and-gsap-flight-motion.md` 同步完成。
- [ ] `pnpm --filter @okashi/desktop test`、`pnpm --filter @okashi/desktop typecheck`、`pnpm check:architecture` 与 `pnpm --filter @okashi/desktop build` 全部通过。
