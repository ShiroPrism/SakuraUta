# Design — 当前句学习面密度与辞書形

## 1. 不变量

- 只改 `TokenizationPanel.vue`（当前句学习面）。`LyricsMetadataPanel` / `TokenPillFlow` 的词元流视觉、`TokenizerView`、`PosCategory` / `--ok-pos-*` 全部不动。
- 词性色板继续用 0.66.0 的 `posCategoryChipClass(token.pos)`；卡片的 POS 徽标仍是完整词性串。
- 点击整卡仍 `openTokenPopup(token, event)`；TTS、制卡入口与播放上下文不变。
- 数据层不变：仍消费 `LineTokensResponse` 的 `TokenDetail[]`，不新增查询、不改 API。

## 2. 当前实现

`apps/desktop/src/renderer/components/TokenizationPanel.vue`：

- 网格：`grid auto-rows-min grid-cols-2 gap-3 pb-4 sm:grid-cols-3`。
- 卡片：`flex min-h-[152px] flex-col ... p-3`。
- 内容：读音（`text-xs`，品牌色）→ 词形（`text-xl font-semibold`）→ 罗马音（`text-xs`，`v-if`）→ POS 徽标（`mt-auto`，10px，色组 chip）。
- 空白来源：`min-h-[152px]` + `mt-auto`，内容约 70px，剩余约 80px 被 POS 推到卡底。

## 3. 改动

### 3.1 卡片内容

- 保留读音、词形、POS 徽标。
- **移除常显罗马音**（`token.romaji` 仍保留在数据与 tooltip 中）。
- **词形行内右侧加辞書形**，仅当 `showBaseForm(token)`：`token.base !== token.surface` 且 `PosCategory` 为 `noun / verb / adjective / modifier`；`function`（助詞/助動詞）与 `other` 不显示，避免语法词噪声。形式为 `集め → 集める`（箭头 + 小号次级色），不单独占行，避免同排卡片高度差。

```html
<div class="flex min-w-0 flex-wrap items-baseline gap-x-1.5 gap-y-0.5">
  <span class="text-xl font-semibold text-[var(--ok-text-primary)]">{{ token.surface }}</span>
  <span v-if="showBaseForm(token)" class="min-w-0 break-words text-xs text-[var(--ok-text-secondary)]">
    <span class="text-[var(--ok-text-muted)]">→</span> {{ token.base }}
  </span>
</div>
```

- 词形仍 `text-xl font-semibold text-[var(--ok-text-primary)]`；读音仍 `text-xs text-[var(--ok-token-reading)]`。
- POS 徽标保持 `mt-auto` 底部对齐；外层用 `pt-1.5`（约 10px 实测）与内容隔开，不再是 80px。

### 3.2 密度

- 网格 `gap-3` → `gap-2`（8px）。
- 卡片 `min-h-[152px]` → `min-h-[96px]`；高度由内容驱动（实测约 101.8px；辞書形在词形行内，不额外占行；902 窄宽换行时最高约 119.8px）。
- 保留 `p-3` 与 3 列/2 列断点；不新增 4 列、不做展开态。
- 验收以实测为准：8 词 3 行、行高 ≤ 约 120px、无 80px 空白、POS 与内容 8–12px。

### 3.3 Tooltip 单一来源

把 `TokenPillFlow.vue` 现有的本地 `pillTitle(token)` 上提到 `renderer/utils/tokenDisplay.ts`：

```ts
export function tokenTitle(token: TokenDetail): string
```

内容保持现有格式：`词形 / 词典形 / 读音 / 罗马音 / 词性 / 语种 / 点击查看词典释义`（缺字段跳过）。`TokenPillFlow` 改为 import 该函数，`TokenizationPanel` 卡片新增 `:title="tokenTitle(token)"`。这样当前句学习面与词元流不会各写一份 tooltip。

### 3.4 文档/版本

- `DESIGN.md` §Lyrics Metadata Tokens 的 Shared Surface：把“播放面板左栏仍使用大词卡”改为“紧凑词卡（3 列、约 96px、词形行右侧辞書形；罗马音在 tooltip/词卡）”。
- `CONTEXT.md` 增加「当前句学习面（Current-line Learning Surface）」：播放面板左栏「分词」页签的单词级学习面；与「分词模式」（歌词元信息整首词元流）不同。
- `change-log/0.66.1.md`；root 与 `apps/desktop/package.json` 升 0.66.1。

## 4. 边界与风险

- **长辞書形/长词在窄宽下可能换行**：902 实测最高 119.8px；超过 120px 再考虑 `p-2.5` 或词形 `text-lg`，不先改字号。
- **长辞書形**：`break-words` 允许换行；卡片高度按行增长，POS 仍在底部。
- **空读音**：保留现有空 div（仅 2px margin），不改变卡片顶部对齐；不新增占位。
- **罗马音可访问性**：tooltip 在桌面鼠标/键盘 focus 均可见（原生 `title`）；词卡弹窗仍显示罗马音；不加开关。
- **布局宽度**：3 列在左栏宽时使用横向空间；2 列断点沿用现有 `sm:grid-cols-3`，不新增容器查询。
- **回退**：纯 renderer 展示层，回退 commit 即可；无数据/索引变更。

## 5. 验证（实机）

用截图行「パズルを集め 現在から過去・未来へ」在播放面板左栏验证：
- 8 个词 3 行（3+3+2）；卡片实际高度、POS 与内容间距、无横向溢出。
- `集め` 词形右侧显示 `→ 集める`；`パズル`/`現在`/`未来`/助词不显示辞書形。
- hover 卡片 tooltip 含罗马音；点击 `集め` 打开词卡，词卡仍显示罗马音。
- 双主题、1536 / 1202 / 902×702；键盘 Tab 到卡片仍有焦点环。
