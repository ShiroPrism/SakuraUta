# Design — 词性语义色板与 5 类展示分类

## 1. 不变量

- 颜色是**展示派生层**：原始 `Token.pos`、`PosClass`、`isContentPos`、`isRecallContentPos`、词频统计 SQL 与搜索召回全部不动；不改 schema、不落库、不重建。
- 词性文字永远保留，颜色只做冗余编码；颜色不能成为唯一信息通道。
- 颜色只出现在词性标签/徽标上；词形统一 `text-primary`，读音继续 `--ok-token-reading`。
- 不新增开关：进入分词/词性展示即着色；不新增逐类自定义。
- 5 个色相 + 1 个中性色；不恢复 8+1，不做完整词性色。

## 2. 领域模型：PosClass 与 PosCategory

`PosClass`（现有）是**实词口径**：`content | particle | other`，由 `classifyPos` 从词性首段派生，服务 `isContentPos` / 词频统计与既有展示判定。它不承载颜色。

`PosCategory`（新增）是**展示色组**：

```ts
export type PosCategory = 'noun' | 'verb' | 'adjective' | 'modifier' | 'function' | 'other';
```

两者刻意分开，理由与 `isContentPos` vs `isRecallContentPos` 相同：消费方与变更节奏不同。把 5 色组塞进 `PosClass` 会改变实词谓词的语义，存在静默改变统计/召回的风险。

### 2.1 映射表

| PosCategory | 词性首段 / 完整词性 | 说明 |
| --- | --- | --- |
| `noun` | `名詞-*`（除 `名詞-形容動詞語幹`、`名詞-接尾`） | 含代名詞・数詞・固有名詞・サ変接続 |
| `verb` | `動詞-*` | |
| `adjective` | `形容詞-*`、`形容動詞-*`、`形状詞-*`，以及任何包含 `形容動詞語幹` 段的词性 | IPADIC 的 `名詞-形容動詞語幹`、UniDic/Sudachi 的 `形状詞-*` 归同一组 |
| `modifier` | `副詞-*`、`連体詞-*` | 连用/连体修饰 |
| `function` | `助詞-*`、`助動詞-*` | 语法胶水 |
| `other` | `接続詞-*`、`感動詞-*`、`記号-*`、`補助記号-*`、`空白-*`、`接頭詞-*`、`接頭辞-*`、`名詞-接尾-*`、`接尾辞-*`、`unknown`、空值、非 ja 符号类 | 展示残差，不是语义断言 |

### 2.2 派生规则

```ts
export function posCategory(pos?: string | null): PosCategory
```

- 先 `trim`；空串直接 `other`。
- 用**分段**而不是只看首段：
  - 分段中包含 `形容動詞語幹` → `adjective`（覆盖 `名詞-形容動詞語幹`、`名詞-非自立-形容動詞語幹`）。
  - 首段 `名詞` 且第二段 `接尾` → `other`（IPADIC 接尾）。
  - 首段 `接頭詞` / `接頭辞` / `接尾辞` → `other`。
- 其余走 `posHead` switch：`名詞→noun`、`動詞→verb`、`形容詞/形容動詞/形状詞→adjective`、`副詞/連体詞→modifier`、`助詞/助動詞→function`、default `other`。
- 不预埋 `lang` 参数：当前索引只产出日语 token；未来加 ko/zh/en 时再加映射行，不先造空参数。

### 2.3 边界

- IPADIC な-形容词首段是 `名詞`；只按 `posHead` 会把 `静か`/`綺麗` 染成名词色。完整词性串拦截是**正确性要求**，不是可选优化。
- `連体詞` 当前不在 `CONTENT_POS_HEADS`，在 `PosClass` 下仍归 `other`；本次只在 `PosCategory` 把它归 `modifier`，不改 `PosClass`。
- `接続詞` / `感動詞` 保持中性，不进第 6 色；若之后实测 `でも`/`だから` 难扫，再升第 6 色，不改 5 色骨架。
- `名詞-サ変接続` 仍是 `noun`；`名詞-非自立-形容動詞語幹` 归 `adjective`。

## 3. 色板

### 3.1 Token

在 `App.vue` 的 `.okashi-theme, :root`（暗色）与 `.okashi-theme[data-theme='light'], html[data-theme='light']`（亮色）各定义：

```css
--ok-pos-noun: …;
--ok-pos-verb: …;
--ok-pos-adjective: …;
--ok-pos-modifier: …;
--ok-pos-function: …;
--ok-pos-other: var(--ok-text-muted);
```

不注册到 `globals.css` 的 `@theme inline`：继续用 `text-[var(--ok-pos-noun)]` 这类 arbitrary value，避免 0.33.4 的 `--color-*` 撞名类事故。`--ok-token-pos-bg` / `--ok-token-pos-text` 在 5 处消费方迁移后删除。

### 3.2 初始色值（以实测对比度为准）

暗色（surface-2 `#202024`）：

| 类别 | 初值 | 语义 |
| --- | --- | --- |
| 名詞 | `#56b4e9` | 稳定、指称 |
| 動詞 | `#ff8a65` | 动作、能量 |
| 形容詞系 | `#4fd1a5` | 性质、状态 |
| 修飾 | `#e39ad0` | 次级修饰 |
| 付属語 | `#f5c04a` | 语法胶水、高频 |
| その他 | `#9a9aa3` | 残差 |

亮色（surface-2 `#f4f4f5`）：

| 类别 | 初值 |
| --- | --- |
| 名詞 | `#00629b` |
| 動詞 | `#b33f00` |
| 形容詞系 | `#006b4f` |
| 修飾 | `#8e3a6d` |
| 付属語 | `#8a5a00` |
| その他 | `#5f5f69` |

- 色相锚定 Okabe-Ito（色盲安全 8 色）后按明暗调明度；橙色与朱红在 10px 可能接近，实测分不清时优先调整付属語（换低饱和琥珀/橄榄），不动前四个。
- 修饰的紫红与品牌粉可能接近；实测若与读音 brand-text 混淆，把修饰改为偏紫的 violet，并记录在设计文档。
- 色值不是最终契约；最终以双主题、实际 chip 背景下的 `getComputedStyle` 对比度 ≥ 4.5:1 为准。

### 3.3 Chip 背景

- 词块内词性标签（`TokenPillFlow`）：无背景，直接文字色，背景为 `surface-2`。
- chip（词卡、播放面板、调试词表、词频表）：`bg-[color-mix(in_srgb,var(--ok-pos-*) _8%,var(--ok-surface-2))]`。
- **锚定 `surface-2` 而不是 `transparent`**：卡片 hover 到 `surface-3` 时 chip 底不变，避免对比度随父级 hover 掉到 4.5:1 以下；实测亮色 verb chip 在 surface-3 上会降到 4.09。
- `other` 用独立中性色（暗 `#9a9aa3` / 亮 `#5f5f69`），不复用 `text-muted`：`text-muted` 在亮色 surface-2 的 8% chip 上只有 4.36:1。
- 不新增 `--ok-pos-*-bg` token；背景由文字色 `color-mix` 派生，保持 6 个 token 一套语义。

## 4. 渲染层

### 4.1 单一映射

`renderer/utils/tokenDisplay.ts` 新增：

```ts
const POS_CATEGORY_TEXT_CLASS: Record<PosCategory, string> = { … };
const POS_CATEGORY_CHIP_CLASS: Record<PosCategory, string> = { … };
export function posCategoryTextClass(pos?: string | null): string;
export function posCategoryChipClass(pos?: string | null): string;
export { posCategory, type PosCategory };
```

类字符串必须是**完整字面量**（Tailwind 扫描）；不要在组件里拼 `text-[var(--ok-pos-${x})]`。

### 4.2 消费方

| 文件 | 变更 |
| --- | --- |
| `components/tokenizer/TokenPillFlow.vue` | 删除 `surfaceClass`；词形统一 `text-[var(--ok-text-primary)]`；词性标签用 `posCategoryTextClass(token.pos)`；读音不变 |
| `components/WordDetailPopup.vue` | 词性 chip 用 `posCategoryChipClass(selectedToken?.pos)` |
| `components/TokenizationPanel.vue` | POS 徽标用 `posCategoryChipClass(token.pos)` |
| `components/tokenizer/TokenTable.vue` | 词性列 chip 用 `posCategoryChipClass(row.token.pos)` |
| `components/stats/WordStatRow.vue` | 词性 chip 用 `posCategoryChipClass(stat.pos)` |

`tokenDisplay.ts` 的 `classifyPos` / `PosClass` 再导出在 `TokenPillFlow` 迁移后无消费方，删除；`posHead` 继续保留。

## 5. 文档与版本

- `DESIGN.md`：Colors 增加 Semantic POS Palette（5+中性、只挂标签、不是品牌强调色）；Lyrics Metadata Tokens 删除三档词形色，改为词形统一主文字色 + 词性标签语义色。
- `CONTEXT.md`：在「单词与读音」增加「词性粗类（PosClass）」「词性展示分类（PosCategory）」两条，明确二者不同。
- `docs/glossary.md`：增加词性口径与展示分类表，记录 token 名、IPADIC 坑与“不改 raw pos/统计/召回”。
- `.trellis/spec/frontend/index.md`：更新歌词元信息分词契约里的词块视觉描述。
- `change-log/0.66.0.md`：记录行为变化、验证与已知边界。
- root `package.json` 与 `apps/desktop/package.json`：0.65.0 → 0.66.0。

不写 ADR：视觉展示分类可逆，不满足 ADR 的“难以回退”条件；领域口径已由 CONTEXT.md / glossary 记录。

## 6. 风险与回退

- **IPADIC な-形容词**：必须用完整词性串拦截；测试覆盖 `名詞-形容動詞語幹` 与 `名詞-非自立-形容動詞語幹`。
- **对比度**：chip 的实底混色会降低文字对比度；8% + surface-2 初值 + 实测，不达标就降 alpha 或调明度；hover 状态必须与静息状态一致，不能依赖父级背景。
- **色相混淆**：橙/朱红、紫红/品牌粉；用 CVD 模拟 + 10px 实机检查，不靠截图主观判断。
- **包改动**：`packages/core` 改动后桌面端走 `dist`，必须 `pnpm build` 并重启 dev 应用再验 UI。
- **回退**：纯展示层，回退 commit 即可；无数据迁移、无重建、无 schema 变更。
