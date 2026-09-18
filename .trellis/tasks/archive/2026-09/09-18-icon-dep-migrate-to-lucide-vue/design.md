# 设计：lucide-vue-next → @lucide/vue

对应 `prd.md` R1–R8。证据与复现方法见 `research/lucide-package-audit.md`。

## 边界

- 仅 `apps/desktop/src/renderer/**` 的 import 具名与 1 处类型定义，外加 `apps/desktop/package.json` / `pnpm-lock.yaml` / 规范文档 / change-log。
- 不触碰 Main/IPC、索引、搜索、NLP 链路；`packages/*` 无引用，Node 可独立运行边界不变（R8）。
- 不改 `components.json`（`"iconLibrary": "lucide"` 对两个包名都成立），不改 `router.ts` 的路由 `id`/`name`。

## 数据流不变量（为什么改名安全）

图标以**组件引用**而非字符串流转：

- `router.ts:25-33` `SIDEBAR_ITEMS[].icon: <Component>` → `types/ui.ts:30` `icon: LucideIcon` → `SidebarNav.vue:36` `<component :is="item.icon" :size="20" />`
- 同理 `SongListPanel.vue:222-226` 排序菜单、`CustomTitleBar.vue:14,30,58` 等三元切换

持久化侧 `NAVIGATION_STORAGE_KEY = 'okashi:desktop-nav'` 存的是导航 `id`，与图标符号无关。因此替换 import 具名不改变任何运行时取值，只改编译期符号。

## D1 换 import 来源：脚本化，限定在 from 子句

`from 'lucide-vue-next'` → `from '@lucide/vue'`，31 个文件一次替换。

- 匹配模式锚定完整 `from 'lucide-vue-next'` 子串，不做宽泛词替换，避免误伤 `PlayerProgressBar.vue:183` 的 `event.key === 'Home'` 与 `songLibraryService.ts:439` 的英文注释（prd 风险 1）。
- 替换后必须逐字确认残留为 0（R1 判据）。

## D2 图标符号改用 canonical 名（R2）

alias 属上游兼容层，不押注其长期存在。仅 4 个名字、8 个改动点：

| 文件:行 | 改动 |
|---|---|
| `router.ts:3` | import `Home` → `House`，`BarChart3` → `ChartColumn` |
| `router.ts:25` | `icon: Home` → `icon: House` |
| `router.ts:29` | `icon: BarChart3` → `icon: ChartColumn` |
| `WordStatsView.vue:145` | import `Filter` → `Funnel`，`Loader2` → `LoaderCircle` |
| `WordStatsView.vue:24` | 模板 `<Filter …>` → `<Funnel …>` |
| `WordStatsView.vue:53,104` | 模板 `<Loader2 …>` → `<LoaderCircle …>` |
| `TokenizerView.vue:192` | import `Loader2` → `LoaderCircle` |
| `TokenizerView.vue:58` | 模板 `<Loader2 …>` → `<LoaderCircle …>` |

模板里的标签名与 import 具名必须同步，Vue SFC 编译器按 setup 作用域解析，漏改一处即构建报未定义组件。

## D3 `types/ui.ts` 的类型（R3）

原设计假设新包不导出 `LucideIcon`、需本地派生类型。**该假设被实现阶段证伪**：`dist/lucide-vue.d.ts` 末行是 `export type { IconNode, LucideIcon, LucideProps };`（1.32.0 与 1.47.0 皆然，后者另含 `LucideIconData`/`LucideIconNode`）。误判起因于检测脚本用 `export\s*\{` 正则，匹配不到 `export type {`；正确性以 tsc 探针确认（同探针把名字换成不存在的成员会得到 `TS2305`，故非假阴性）。

最终形态：`types/ui.ts:2` 只把来源换成 `@lucide/vue`，`LucideIcon` 直接来自包，`:30` 的 `icon: LucideIcon` 与消费方（`router.ts`、`SidebarNav.vue`）零改动。

被否掉的备选（若上游将来真移除该导出，可回退到 A）：

| 方案 | 取舍 |
|---|---|
| A. `import type { Music } from '@lucide/vue'` + `type LucideIcon = typeof Music` | 保留精确函数式组件类型，模板上 `:size`/`:stroke-width` 仍受校验；仓库有同型写法 `SongListPanel.vue:218` `icon: typeof Music` |
| B. 退化为 Vue 的 `Component` | 一处改动最少，但丢掉图标 props 的类型约束 |
| C. 手抄 `FunctionalComponent<LucideProps>` 定义 | 等于把上游类型 fork 进仓库，最易过期 |

## D4 依赖删除与 lockfile

1. 代码与类型全部切换完成后，`pnpm --filter @okashi/desktop remove lucide-vue-next`（同时改写 `apps/desktop/package.json` 与 `pnpm-lock.yaml`）。
2. 立即 `git diff pnpm-lock.yaml` 核查改动包**仅**涉及 lucide（R5、风险 2）。若出现无关条目漂移，回退 lockfile 后改用「只移除该依赖 + `pnpm install --lockfile-only`」重跑。
3. 顺序不可颠倒：先删依赖会让中间态无法 typecheck 定位是代码问题还是解析问题。

## D5 验证口径

- 静态：`grep` 残留 → `pnpm typecheck` → `pnpm lint` → `pnpm --filter @okashi/desktop build`
- 体积：`out/renderer/assets/index-*.js` 基线 1,210,002 B，迁移后同量级即视为未重复打包（两包均 `sideEffects: false` + 图标级模块，理论上等量替换）
- 视觉：几何比对已证明 55/57 完全一致，故只需人眼确认 `BookOpen`（词典管理、单词详情浮窗）与 `CalendarDays`（歌曲列表排序菜单）两处，加一遍全量图标冒烟（prd 验收清单）

## D6 回滚

单提交、纯符号级替换，`git revert` 即可完全回退；无 schema、无 IPC 契约、无持久化格式变化，回滚不需要重建索引或清理数据。

## 提交拆分建议

- 一次提交完成 R1–R6（代码 + 依赖 + lockfile），因为「删依赖」与「切 import」互为前提，拆开会出现不可构建的中间态。
- 规范与 change-log（R7）并入同一提交，避免 `quality-guidelines.md:59` 的示例与真实依赖长期矛盾。
