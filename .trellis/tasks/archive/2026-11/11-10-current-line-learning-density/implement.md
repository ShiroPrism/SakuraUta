# Implement — 当前句学习面密度与辞書形

## 执行顺序

### 1. 共享 tooltip

- [ ] `apps/desktop/src/renderer/utils/tokenDisplay.ts`：新增 `tokenTitle(token: TokenDetail): string`，内容与 `TokenPillFlow.vue` 现有 `pillTitle` 一致（词形 / 词典形 / 读音 / 罗马音 / 词性 / 语种 / 点击查看词典释义）。
- [ ] `apps/desktop/src/renderer/components/tokenizer/TokenPillFlow.vue`：删除本地 `pillTitle`，改用 `tokenTitle`；视觉不变。
- [ ] 验证：`pnpm --filter @okashi/desktop build`（typecheck + renderer）。

### 2. 当前句学习面紧凑化

- [ ] `apps/desktop/src/renderer/components/TokenizationPanel.vue`
  - 网格 `gap-3` → `gap-2`。
  - 卡片 `min-h-[152px]` → `min-h-[96px]`；保留 `p-3`、`grid-cols-2 sm:grid-cols-3`。
  - 删除常显罗马音块（`token.romaji` 仍由 tooltip/词卡提供）。
  - 词形行内右侧新增辞書形：`v-if="showBaseForm(token)"`（实词类且 `base !== surface`；助词/その他不显示），显示为 `→ 集める`；不单独占行。
  - 卡片按钮加 `:title="tokenTitle(token)"`。
  - POS 徽标保留 `mt-auto` 与 `posCategoryChipClass(token.pos)`；不改变词性色。
- [ ] 新增 `apps/desktop/tests/token-display-base-form.test.mjs`：实词显示；助词/その他/同形/空 base 不显示。
- [ ] 验证：`pnpm --filter @okashi/desktop build`。

### 3. 文档/版本

- [ ] `DESIGN.md` §Lyrics Metadata Tokens 的 Shared Surface：大词卡 → 紧凑词卡（3 列、约 96px、辞書形行；罗马音在 tooltip/词卡）。
- [ ] `CONTEXT.md`：新增「当前句学习面（Current-line Learning Surface）」定义，明确与「分词模式」不同。
- [ ] `change-log/0.66.1.md`：变化 / 验证 / 已知边界。
- [ ] root 与 `apps/desktop/package.json`：0.66.0 → 0.66.1。

## 验证命令

```bash
pnpm --filter @okashi/desktop build
pnpm check:renderer
pnpm check:architecture
pnpm check:theme-tokens
```

## 实机验证（DOM / computed style）

前提：dev 实例加载本次源码；窗口置前（hidden 时 CSS 过渡/动画不推进）。

1. 播放一首歌 → 打开全屏播放面板 → 左栏「分词」页签。用「パズルを集め 現在から過去・未来へ」这一行。
2. 量 8 个卡片（3+3+2）的 `getBoundingClientRect().height`：不得再有 152px 空卡；3 行、行高 ≤ 约 120px。
3. 量 POS 徽标与上一行内容的垂直间距：8–12px（不是 80px）；POS 底部对齐。
4. `集め` 卡显示 `辞書形 集める`；`パズル`/`現在`/`未来`/助词卡不显示辞書形行。
5. hover 卡片：原生 title 含 `词形 / 词典形 / 读音 / 罗马音 / 词性`；点击 `集め` 打开词卡，词卡仍显示罗马音。
6. 双主题：同时设置 `<html data-theme>` 与根容器 `data-theme`；记录卡片底色、POS 色与对比度不变。
7. 宽度：1536 / 1202 / 902×702；根 `scrollWidth === clientWidth`，`.ok-scroll` 无横向溢出；3 列/2 列词序正确。
8. 键盘：Tab 到卡片仍有 2px brand focus outline；Esc/遮罩关闭词卡不变。

## 回退点

- 1 与 2 可独立回退；纯 renderer 展示层，无数据/索引变更。
- 若辞書形行导致行高 >120px，先调 `p-2.5` 或网格 gap，不先改词形字号。
