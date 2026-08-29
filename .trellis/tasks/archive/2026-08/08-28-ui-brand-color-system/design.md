# Design — CureIdol Pink 品牌色系统（技术设计）

## 现状（侦察结论）

- 双体系并存：主界面消费 `App.vue` 全局 `<style>` 的 `--ok-*`（暗/亮两套，约 600 处引用）；15 个 `components/ui/*` shadcn 原语消费 `globals.css` 的 oklch 语义 token（`@theme inline` 映射）。两套数值目前不一致。
- Tailwind v4（CSS-first，无 tailwind.config），dark 由 `data-theme` 驱动；`:root` 即暗色。
- 现行契约：`DESIGN.md` + ADR-0012，单一低饱和紫 `--ok-accent #655cae` / `--ok-accent-text #a9a1dd`，中性高对比 CTA。`#ED2D7A` 在源码中零出现。
- 硬编码点：`useLyricsDisplay.ts:20,104` 的 `#ff4d4f`；13 处 `rgba(8,5,18,…)` 紫调阴影；Anki 导出 CSS（范围外）。
- 兼容别名层（`--ok-control-*`、`--ok-chip-*`、`--ok-shell-*`、`--ok-token-*`、`--ok-scrollbar-*`）全部引用核心变量，重定义核心值后自动跟随。

## 策略：就地重建 + 改名收敛，不引入第三套体系

1. **保留 `--ok-*` 命名空间**作为唯一契约（600 处引用不动），重定义值到新中性色板 + 品牌色家族。
2. **`--ok-accent*` 家族整体改名为 `--ok-brand*`**（约 90 处机械替换，子任务 A 一次性完成），词义对齐用户指令（`text-brand`、`bg-brand` 语义）。
3. **`--ok-cta/--ok-on-cta` 退役**：主操作改为品牌填充（引用少，直接迁移消费点后删除）。
4. **`globals.css` 改为引用 `--ok-*`**：`:root` 语义变量指向 `var(--ok-*)`，删除其独立亮色块（随 `--ok-*` 自动切换），并在 `@theme inline` 扩展 `brand / surface` 工具类。shadcn 原语由此自动对齐。
5. **DESIGN.md 先于组件修订**；新写品牌色系统 ADR 取代/修订 ADR-0012（实际编号 ADR-0014，0013 已被词频统计占用）。

## 色板设计

### 中性色（Dark，默认）— 用户给定值 + 两处推导修正

| Token | 值 | 说明 |
|-------|-----|------|
| `--ok-base` | `#111113` | 页面底色（用户值） |
| `--ok-surface-1` | `#18181B` | 面板/侧栏外壳 |
| `--ok-surface-2` | `#202024` | 卡片/输入底/浮层 |
| `--ok-surface-3` | `#27272A` | hover/raised/菜单 |
| `--ok-surface-active` | `#303035` | active/pressed（新增） |
| `--ok-divider` | `#212124` | 分隔线（比 subtle 更弱，推导） |
| `--ok-border` | `#27272A` | **默认边框 = 用户「subtle」档**（见下方决策） |
| `--ok-border-strong` | `#3F3F46` | 输入/控件边框（用户「border」档） |
| `--ok-border-emphasis` | `#52525B` | 聚焦辅助/禁用边框（用户「strong」档） |
| `--ok-text-primary` | `#F4F4F5` | 主文本 |
| `--ok-text-secondary` | `#A1A1AA` | 辅助文本（≈6.9:1 @surface-1） |
| `--ok-text-muted` | `#8F8F98` | 次弱文本（**修正**，见下） |
| `--ok-text-disabled` | `#52525B` | 禁用文本（WCAG 豁免，新增） |

**修正 1（文本第三级）**：用户给定 `#71717A` 对 `#18181B` 实测约 3.6:1，不满足 PRD 第 4 条「可读性优先 / ≥4.5:1」。取中性无紫的 `#8F8F98`（≈5.4:1 @surface-1、≈5.0:1 @surface-2），达标且保持锌灰阶气质。实施时以 CDP 实测为准微调。

**修正 2（边框档位分配）**：用户给定三档边框值照单保留，但**默认 `--ok-border` 采用最弱档 `#27272A`**，因为 PRD 红线第 5 条「不得让所有卡片都有明显边框」——当前 62 处 `--ok-border` 消费点多为面板/卡片边框，若默认即 `#3F3F46` 会整体变重。输入/控件类在子任务 B–D 逐点升级到 `--ok-border-strong`。

### 品牌色家族（Dark）— 围绕 #ED2D7A 推导

| Token | 值 | 用途 / 推导 |
|-------|-----|------|
| `--ok-brand` | `#ED2D7A` | **锁定**。填充：播放键、进度条、Primary/CTA 按钮、Slider、Logo |
| `--ok-brand-hover` | `#F04E8F` | 填充 hover（OKLCH L +~0.06，同色相） |
| `--ok-brand-active` | `#D01E67` | 填充 active（L −~0.06） |
| `--ok-brand-text` | `#F06A9C` | 品牌**文本**：当前歌词行、链接、当前播放标题（≈5.2:1 @surface-3，全部表面 ≥4.5）。同色相提亮，不改品牌识别 |
| `--ok-brand-subtle` | `rgba(237,45,122,0.12)` | 选中/激活洗层（替代旧 accent-wash） |
| `--ok-brand-muted` | `rgba(237,45,122,0.45)` | 品牌弱边框/徽章边（推导） |
| `--ok-brand-foreground` | `#FFFFFF` | 品牌填充上的图标/大字（4.0:1，满足非文本 ≥3:1；小字禁用） |
| `--ok-on-accent` 等旧名 | 删除 | 全库替换后移除 |

> `#ED2D7A` 直接作文本对 surface-1 约 4.4:1，临界不达标，故文本语义用 `--ok-brand-text` 提亮变体；填充场景（按钮/进度条/播放键）一律原值 `#ED2D7A`。这与旧契约 accent/accent-text 的拆分同构。

### 语义色

| Token | Dark 值 | 说明 |
|-------|-----|------|
| `--ok-danger` | `#E5484D` | **由 `#d96a73` 改偏正红**：旧值与品牌粉色相差，易混淆（≈4.8:1 @base） |
| `--ok-overlay` | `rgba(0,0,0,0.50)` | 封面背景遮罩，改中性黑（原为紫调） |
| 阴影 | `rgba(0,0,0,…)` | 13 处 `rgba(8,5,18,…)` 统一改纯黑透明 |

### Light 覆盖（等价推导，品牌不褪色）

| Token | 值 | 说明 |
|-------|-----|------|
| `--ok-base / surface-1/2/3` | `#FAFAFA / #FFFFFF / #F4F4F5 / #E4E4E7` | 锌白阶 |
| `--ok-surface-active` | `#D4D4D8` | |
| `--ok-border / strong / emphasis` | `#E4E4E7 / #D4D4D8 / #A1A1AA` | |
| `--ok-text-primary / secondary` | `#18181B / #52525B` | |
| `--ok-text-muted` | `#6B6B73` | ≈4.9:1 @surface-2（`#71717A` 在 surface-2 上 4.45 临界，压暗一档） |
| `--ok-text-disabled` | `#A1A1AA` | |
| `--ok-brand` | `#ED2D7A` | 填充保持原值（白字图标 4.0:1 ≥3:1） |
| `--ok-brand-hover / active` | `#D92068 / #C21A5D` | 亮色下 hover 加深 |
| `--ok-brand-text` | `#C71E60` | ≈5.6:1 @白（亮色文本必须加深） |
| `--ok-brand-subtle` | `rgba(237,45,122,0.08)` | |
| `--ok-danger` | `#D03B3B` | ≈5.1:1 @白 |

> 所有推导值在子任务 A 实施后以 CDP 实测对比度复核并写回 DESIGN.md §8；若临界则微调 ±1 档亮度。

## globals.css（shadcn 层）对齐

```
:root {
  --background: var(--ok-base);
  --foreground: var(--ok-text-primary);
  --primary: var(--ok-brand);            /* bg-primary = 品牌填充 */
  --primary-foreground: var(--ok-brand-foreground);
  --secondary / --muted: var(--ok-surface-2/3);
  --muted-foreground: var(--ok-text-muted);
  --accent: var(--ok-surface-3);         /* shadcn 'accent' = hover 表面，非品牌 */
  --accent-foreground: var(--ok-text-primary);
  --destructive: var(--ok-danger);
  --border / --input: var(--ok-border-strong);
  --ring: var(--ok-brand);               /* Focus Ring = 品牌 */
  --sidebar*: 对应 --ok-* 表面/文本
}
```
删除 `[data-theme='light']` 独立块（变量已引用 `--ok-*`，自动跟随）。`@theme inline` 追加：`--color-brand(-hover/-active/-text/-subtle)`、`--color-surface(-1/-2/-3/-active)`、`--color-base`，产出 `bg-brand`、`text-brand-text`、`bg-surface-2` 等工具类，满足指令第十一节的组件书写形态。

## 组件语义映射（供 B–D 执行）

| 场景 | 旧 | 新 |
|------|----|----|
| 侧栏选中 | accent-wash + text-primary | `brand-subtle` 底 + `text-primary`（+可选 1px `brand-muted` 边） |
| 当前歌词行 | accent-text | `brand-text` |
| 当前播放歌曲（列表/队列） | accent-text | `brand-text`（仅标题/指示，不整行染色） |
| 播放主键 | 中性 CTA 亮面 | `brand` 圆形填充 + 白图标，hover→brand-hover，active→brand-active |
| 进度条填充 | accent | `brand`；缓冲/轨道保持中性 |
| Slider（音量/字号等） | accent | `brand` |
| Primary/CTA 按钮 | 中性亮面 | `brand` 填充（每视图 ≤1 个） |
| 强调按钮（应用/制卡） | accent 填充 | 保持填充语义，值随 brand（与 CTA 冲突时降为次级） |
| Focus ring | 灰 | `brand`（2px，offset 1px） |
| Active Tab | accent wash | `brand-subtle` + `brand-text` 或顶部 2px `brand` 指示 |
| 链接/可跳转标题 | accent-text | `brand-text` |
| 命中词高亮 | accent wash/text | `brand-subtle` + `brand-text` |

## 契约与文档修订（子任务 A 内）

1. **ADR-0014**（新，原计划 0013 被占用顺延）：背景（品牌决策）→ 决策（恢复单一品牌色 #ED2D7A、中性锌底色、主操作品牌化、muted/border 两处修正）→ 明确取代/修订 ADR-0012 决策 1、2，保留 3–7 → 后果与回滚。
2. **DESIGN.md**：§1 氛围改「中性深色音乐播放器」；§2 token 表整体替换；§7 组件规范按上表更新；§8 对比度表实测重录；§9 Don't 删除旧三色禁令，改写为「三色体系已废止；`#ED2D7A` 为唯一品牌色，禁止引入第二 Accent」+ 其余禁令保留；§10 token 清单更新。
3. **change-log**：全部子任务完成后新建 `0.13.0`（功能重构级别）。

## 权衡与风险

- **视觉基调从紫夜转为中性锌**：与 ADR-0012 决策 1 相反，为用户明确指令，ADR-0014 记录。
- **品牌粉与危险红邻近**：通过把 danger 推向正红（#E5484D）+ 「颜色不单独承载语义」规则缓解。
- **一次改名 ~90 处**：机械替换 + grep 零残留校验 + 构建验证，风险低；若构建失败 git revert 单提交即可。
- **亮色模式为次级目标**：暗色为主验收面，亮色抽查 + 对比度达标即可，不做像素级打磨。
- **shadcn `--accent` 语义与品牌撞名**：shadcn 的 `accent` 保留其「hover 表面」原义（灰），品牌语义一律走新 `brand` 词，禁止混用。

## 回滚

纯前端样式与文档变更，每子任务独立提交，`git revert` 即可；无数据/索引迁移，无需 `rebuild`。
