# Implement — 统一阅读正文 16px 与段落解析基线

## 0. 前置

- [x] 确认 `git status --porcelain` 干净；记录基线 `pnpm check:renderer`、`pnpm --filter @okashi/dictionary test`、`pnpm check:architecture`。
- [x] 在 Windows 125% 缩放下截取段落详情基线图，记录原文与整段意思的 computed `font-size` / `line-height` / 首行 `getBoundingClientRect().top`。

## 1. 先改契约

- [x] `DESIGN.md`
  - Typography → Body 改为阅读正文 16px；补充辅助说明 14px、标签 12px 的边界。
  - Grammar Block Detail → Source Lines 改为 16px / 26px，并写明原文与整段意思同字号同基线。
  - 增加一条 Named Rule：Windows 100/125/150/175/200% 下，16px 是正文的整数设备像素基线；不得用 15px 作为阅读正文。
- [x] `CONTEXT.md`
  - 在歌词 / 段落阅读相关区域增加「阅读正文（Reading Body）」术语，明确它不等于所有 14px 以上文字。
  - 补一条「辅助说明」边界，避免后续把所有说明文本一起放大。

## 2. 段落解析

- [x] `apps/desktop/src/renderer/components/GrammarBlockDetailPanel.vue`
  - 原文 `<li>`：`text-[15px] ... leading-7` → `text-[16px] ... leading-[26px]`。
  - 「整段意思」：`text-[16px] leading-6` → `text-[16px] leading-[26px]`。
  - 短语解释、释义、备注、替代理解、跨行来源、语法说明、补充信息、关系解释：`text-[14px] leading-[22px]` / `leading-5` → `text-[16px] leading-[26px]`。
  - 短语本体保持 16px；节标题、时间、语法点、重叠、当前句等标签保持 12px 或既有层级。
  - 原文行网格继续保留 `grid-cols-[minmax(0,1fr)_56px]`；把行对齐从 `items-center` 改为基线对齐，状态格保持固定 16px 高与 56px 列宽。
  - 若 flex / inline-flex 的 baseline 不可靠，只调整状态格的垂直对齐方式；不得用会在不同 DPR 下漂移的魔法 `translateY`。

## 3. 词典释义

- [x] `packages/dictionary/src/render.ts`
  - `buildSandboxedGlossaryDocument` 的 `body`：`font-size: 13px` → `16px`，`line-height: 1.65` 保留。
  - 不改词典自带 CSS、不新增字体、不改暗色反色策略。

## 4. 搜索与 Anki 阅读面

- [x] `apps/desktop/src/renderer/components/SongHitsCard.vue`
  - 命中歌词 `<p>`：`text-sm leading-[1.5]` → `text-[16px] leading-[26px]`。
  - 标题、时间、按钮不变。
- [x] `apps/desktop/src/renderer/components/anki/AnkiCardDialog.vue`
  - 歌词选择行 `<span>`：`text-sm leading-6` → `text-[16px] leading-[26px]`。
  - 译文与底部表单不变。

## 5. 测试

- [x] `apps/desktop/tests/grammar-panel.test.mjs`
  - 更新原文行的 `leading-7` 断言为 `leading-[26px]`。
  - 增加原文与「整段意思」同为 `text-[16px] leading-[26px]` 的断言。
  - 增加固定 56px 状态列仍在、行对齐使用 baseline 的断言。
- [x] `packages/dictionary/tests/import.test.ts`
  - 在 sandboxed document 用例中断言 `font-size: 16px` 与 `line-height: 1.65`。
- [x] `apps/desktop/tests/reading-body-typography.test.mjs`（新）
  - 静态断言 `SongHitsCard.vue`、`AnkiCardDialog.vue` 的阅读正文为 `text-[16px] leading-[26px]`。
  - 静态断言 `DESIGN.md` 不再包含 `15px、行高 28px`，并包含 16px / 26px 契约。
  - 断言 `CONTEXT.md` 含「阅读正文」。

## 5b. 追加修复：换行与读音槽

- [x] `apps/desktop/src/renderer/components/GrammarBlockDetailPanel.vue`
  - `<ol>` 的 `space-y-1.5` → `space-y-2`（8px 组间距）。
  - 原文文字 `<span>` 增加 `grammar-source-line-text` 类；scoped CSS 写 `padding-inline-start: 1em; text-indent: -1em;`。
  - 不改变 16px / 26px、`items-baseline`、56px 状态列与当前句逻辑。
- [x] `apps/desktop/src/renderer/utils/tokenDisplay.ts`
  - 新增 `hasAnyTokenReading(tokens)`：同一展示行只要有一个 `reading` 非空就返回 true。
- [x] `apps/desktop/src/renderer/components/TokenizationPanel.vue`
  - 用 `hasAnyTokenReading(displayableTokens)` 计算 `hasAnyReading`。
  - 读音槽加 `v-if="hasAnyReading"`；有读音时 `mb-0.5 h-4 text-xs` 占位，整行无读音时完全收起。
- [x] `apps/desktop/src/renderer/components/TokenizationPanel.vue`（紧凑高度）
  - 卡片 `min-h-[96px]` 改为仅 `hasAnyReading` 时生效。
  - 词性容器：`hasAnyReading` 时保留 `mt-auto pt-1.5`；整行无读音时改为 `mt-1.5`，紧跟词形。
  - 整行无读音时卡片按内容高度排列；有读音时仍保持 96px 对齐高度。
- [x] `apps/desktop/src/renderer/components/tokenizer/TokenPillFlow.vue`
  - 用 `hasAnyTokenReading(props.tokens)` 计算 `hasAnyReading`。
  - 读音槽 `v-if="hasAnyReading"`；有读音时 `block min-h-[1.25em] text-[10px] leading-tight`，整行无读音时完全收起。
  - 词形 16px / 26px、注音 / 词性 10px、点击与 title 不变。
- [x] `DESIGN.md`
  - Grammar Block Detail → Source Lines 补「单行内换行 1em 悬挂缩进；相邻歌词行 8px 组间距」。
  - Lyrics Metadata Tokens / 紧凑词卡补「同一行有读音才保留读音槽；整行无读音（英语歌词）收起，不得强制留白」。
- [x] 测试：
  - `grammar-panel.test.mjs` 断言 `space-y-2`、`grammar-source-line-text` 与 scoped CSS 的 `padding-inline-start: 1em; text-indent: -1em;`。
  - `reading-body-typography.test.mjs` 断言两个组件使用 `hasAnyTokenReading` 与 `v-if="hasAnyReading"`；有读音时槽位有固定高度。
  - 新增 `hasAnyTokenReading` 纯函数用例：英文整行空读音 → false；日语混合行 → true；空数组 → false。
  - 断言 `TokenizationPanel` 的 `min-h-[96px]` 与 `mt-auto` 仅在 `hasAnyReading` 时生效，英语行无固定高度。
- [x] 实机：
  - 日语混合行：无读音 `Leo` 与有读音 `need` / `初音ミク` 的词形顶部差 ≤1px。
  - 英文整行：`I / 'm / starting / with / the / man / in / the / mirror` 词形上方无空槽，词形贴顶；卡片高度回到内容高度，词性与词形之间无大空隙。
  - 当前句切换仍无横向/纵向抖动。

## 6. 验证

- [x] 静态门禁：
  - `pnpm --filter @okashi/desktop build`
  - `pnpm check:renderer`
  - `pnpm --filter @okashi/dictionary test`
  - `pnpm typecheck`
  - `pnpm test`
  - `pnpm check:architecture`
- [x] 实机（Windows 125%，先 `pnpm build` 并重启 dev 实例）：
  - 打开段落解析详情，确认原文 / 整段意思 / 语法解释 computed `font-size: 16px`、`line-height: 26px`。
  - 测量原文首行与整段意思首行基线差 ≤1px；当前句与原文基线差 ≤1px。
  - 切换当前句 / 试听，确认正文起点、宽度、行高、行顶不抖动，56px 状态列仍在。
  - 搜索一条命中，确认命中歌词 computed 16px / 26px。
  - 打开 Anki 选句弹窗，确认歌词行 16px / 26px，选句逻辑不变。
  - 打开词典弹窗，确认 iframe 基础字号 16px / 1.65；用无自定义字号覆盖的词典夹具验证。
  - 抓取 1:1 截图作为 AC6 证据；renderer console 无新增 error。
- [x] 证据写入任务目录 `research/`（截图路径、computed style、基线测量、命令输出摘要）。

## 7. 回滚

- 本次无数据迁移。回滚提交即可恢复 15px / 28px 契约与旧行高。
- 若词典外部 CSS 导致布局异常，先回退 R4 单文件改动，不牵连段落解析与搜索 / Anki。
