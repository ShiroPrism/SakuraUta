# 执行计划：lucide-vue-next → @lucide/vue

对应 `prd.md` R1–R8 与 `design.md` D1–D6。按序执行，每步自带判据。

## Step 0 基线留档

```bash
cd apps/desktop && ls -la out/renderer/assets/index-*.js   # 记体积基线 1,210,002 B（若无先 build 一次取基线）
grep -rln "lucide-vue-next" src | wc -l                   # 预期 31
```
回滚点：工作区干净（`git status` clean）。

## Step 1 换 import 来源（D1，覆盖 R1）

对 `apps/desktop/src/renderer/**` 全量替换 `from 'lucide-vue-next'` → `from '@lucide/vue'`（含 `import type` 行）。

判据：`grep -rn "lucide-vue-next" apps/desktop/src` 无输出。
注意：只替换 `from` 子句，不做宽泛词替换（风险 1）。

## Step 2 图标符号改 canonical 名（D2，覆盖 R2）

8 个改动点，逐文件编辑：

- [ ] `router.ts:3` import 具名 `Home`→`House`、`BarChart3`→`ChartColumn`
- [ ] `router.ts:25` `icon: Home`→`icon: House`
- [ ] `router.ts:29` `icon: BarChart3`→`icon: ChartColumn`
- [ ] `WordStatsView.vue:145` import `Filter`→`Funnel`、`Loader2`→`LoaderCircle`
- [ ] `WordStatsView.vue:24` 模板 `<Filter` → `<Funnel`
- [ ] `WordStatsView.vue:53` 模板 `<Loader2` → `<LoaderCircle`
- [ ] `WordStatsView.vue:104` 模板 `<Loader2` → `<LoaderCircle`
- [ ] `TokenizerView.vue:192` import `Loader2`→`LoaderCircle`
- [ ] `TokenizerView.vue:58` 模板 `<Loader2` → `<LoaderCircle`

判据：`grep -rnE "\b(Home|Loader2|Filter|BarChart3)\b" apps/desktop/src/renderer/router.ts apps/desktop/src/renderer/views` 无残留。

## Step 3 补 `LucideIcon` 类型（D3，覆盖 R3）

- [ ] `types/ui.ts:2` 改为 `import type { Music } from '@lucide/vue';` + 本地 `type LucideIcon = typeof Music`（同 `SongListPanel.vue:218` 既有写法）
- [ ] 保留一行注释说明「`@lucide/vue` 未导出 `LucideIcon`」这一非显见原因

判据：`types/ui.ts:30` 的 `icon: LucideIcon` 未变，`SidebarItem` 消费方（`router.ts`、`SidebarNav.vue`）无需改动即可通过 typecheck。

## Step 4 静态验证（先于删依赖）

```bash
cd /d/other-project/Sakura_Uta && pnpm typecheck && pnpm lint
```
失败先回到 Step 1–3 修正，不留到删依赖之后再排错（D4 顺序约束）。

## Step 5 删除弃用依赖（D4，覆盖 R5）

```bash
pnpm --filter @okashi/desktop remove lucide-vue-next
git diff --stat pnpm-lock.yaml        # 核查改动范围
git diff pnpm-lock.yaml | grep -E "^[-+].*(lucide|deprecated)" | head
```

- [ ] `apps/desktop/package.json` 不再含 `lucide-vue-next`，`@lucide/vue` 仍为 `^1.32.0`（R6）
- [ ] `pnpm-lock.yaml` 无 `lucide-vue-next` 解析项
- [ ] lockfile diff 只涉及 lucide；若有无关漂移 → `git checkout pnpm-lock.yaml` 后改用「只编辑 package.json + `pnpm install --lockfile-only`」重跑（风险 2）

## Step 6 构建与体积核对（D5）

```bash
pnpm --filter @okashi/desktop build
ls -la apps/desktop/out/renderer/assets/index-*.js
```
判据：构建通过；体积与 Step 0 基线同量级。

## Step 7 运行期冒烟（覆盖 R4 + 验收清单）

`pnpm dev:desktop`（或 `dev:desktop:browser`）逐项确认图标无缺失方块：

- [ ] 侧栏 9 项导航，重点首页 `House`、歌词统计 `ChartColumn`；点击「歌词统计」确认路由仍解析
- [ ] 单词统计页：筛选按钮 `Funnel`、两处加载中 `LoaderCircle`（加载中态需真实触发一次统计）
- [ ] 分词页：`Table2` 与分析中转圈 `LoaderCircle`
- [ ] 播放相关：底部播放条、全屏播放标题栏、播放器控件（含 `VolumeX` 静音态）
- [ ] Dialog 与 DropdownMenu 各打开一次（原走 `@lucide/vue` 的 5 个组件未受影响）
- [ ] `BookOpen`（词典管理、单词详情浮窗）与 `CalendarDays`（歌曲列表排序菜单）新图形人眼确认可接受
- [ ] 既有主流程不回归：搜索 → 点结果播放 → 歌词联动

## Step 8 文档与规范（R7）

- [ ] `.trellis/spec/frontend/quality-guidelines.md:59` 示例的 `from 'lucide-vue-next'` → `from '@lucide/vue'`
- [ ] 新增 `change-log/0.28.0.md`（依赖变更 → 次版本，AGENTS.md 口径）：记录换包动机（旧包 deprecated）、canonical 改名 4 项、`LucideIcon` 类型本地派生、`BookOpen`/`CalendarDays` 官方重绘、版本锁定 1.32.0 与升级另议
- [ ] 无需 `pnpm dev:cli -- rebuild`（未触及索引/分词/词典）

## Step 9 全量终检

```bash
pnpm typecheck && pnpm test && pnpm --filter @okashi/desktop build
grep -rn "lucide-vue-next" . --exclude-dir=node_modules --exclude-dir=out --exclude-dir=.git | grep -v "^./.trellis/tasks/archive" | grep -v "^./change-log"
```
判据：命令链通过；残留仅剩历史 change-log 与归档任务的记述性文字。

## 风险文件

- `types/ui.ts` — 类型契约源头，改动会影响 `router.ts`/`SidebarNav.vue`/`SongListPanel.vue` 的类型推断
- `router.ts` — 侧栏导航表，图标改名与路由 `id` 同行，误删 `id` 会静默改变导航行为
- `pnpm-lock.yaml` — 唯一非代码类高风险 diff，需按 Step 5 核查范围

## 回滚

单提交 revert（D6）。若仅 lockfile 漂移，`git checkout pnpm-lock.yaml` 局部回退。均不需重建索引。

## 执行结果（2026-09-18 完成）

| Step | 状态 | 实测 |
| --- | --- | --- |
| 0 基线 | ✅ | 1,210,002 B；`src` 内 31 个文件含旧包 |
| 1 换来源 | ✅ | 31 文件改动，`grep lucide-vue-next apps/desktop/src` 为空 |
| 2 canonical 改名 | ✅ | 4 组符号 × 9 处（import + 模板标签）；`id`/`label`/路由名未动 |
| 3 类型 | ⚠️ 已偏离并改正 | 原计划"本地派生 `LucideIcon`"作废：新包 d.ts 末行 `export type { IconNode, LucideIcon, LucideProps };` 确实导出，`types/ui.ts:2` 只换包名、**不加**任何"未导出"注释（否则会写入假话）。prd/design/research 已同步纠正 |
| 4 typecheck + lint | ✅ | 均在删依赖*之前*跑通（D4 顺序） |
| 5 删依赖 | ✅ | lockfile 0 增 / 13 删，仅 lucide；`@lucide/vue` 仍 `^1.32.0` → 1.32.0(vue@3.5.29) |
| 6 构建 | ✅ | `✓ 2585 modules`；产物 1,212,341 B（+0.19%），旧包字样 0 次、新包许可头 66 次 |
| 7 冒烟 | ✅（2 条例外） | AGENTS.md 的 `outputs/verify-app-shell.mjs` 仓库内不存在，改用浏览器连 `127.0.0.1:5173` + DOM 采集 `svg.lucide` 类名：侧栏九项（含 `lucide-house`/`lucide-chart-column`）、`lucide-funnel`、`lucide-table-2`、`lucide-book-open`、排序菜单 `lucide-calendar-days`，24 个 SVG 无空节点、控制台零 error。例外：① `LoaderCircle` 加载分支因统计缓存未采到实机样本（由产物含该图标 + 同文件 `Funnel` 已实测覆盖）；② "打开一次 Dialog/DropdownMenu" 不可执行——那 5 个 `ui/*` 组件在全 renderer 零引用方，属死代码 |
| 8 文档 | ✅ | `quality-guidelines.md` 示例改 `@lucide/vue` 并加 canonical 名规约；新增 `change-log/0.28.0.md` |
| 9 终检 | ✅ | `pnpm test` 全绿（indexer 的 `Index failed … EIO` 是故障模拟用例日志）；独立复核（trellis-check）审 34 文件 + 6 类旁路渠道，0 缺陷 |

待用户完成：`BookOpen`、`CalendarDays` 两处官方新图形的人眼确认（`#/settings` 词典区、`#/library` 排序菜单）。提交未做。
