# 统一图标依赖：lucide-vue-next 迁移到 @lucide/vue

## Goal

桌面端图标只保留一个仍在官方维护的来源。把 renderer 侧 31 个文件对已弃用包 `lucide-vue-next` 的引用统一到现行包 `@lucide/vue`，随后从依赖清单中移除 `lucide-vue-next`。

用户价值：不再出现「装了两个图标包、shadcn 生成组件用 A、手写组件用 B」的分裂；停止依赖一个上游不再更新图标与安全修复的弃用包；后续 `npx shadcn-vue add` 生成的 import 与项目手写代码天然一致，无需手改。

## Background（为什么方向与原始诉求相反）

原始诉求是「把 `@lucide/vue` 迁到 `lucide-vue-next`」。实测证明方向应颠倒：`lucide-vue-next@1.0.0` 已被官方标记 `deprecated`，官方 v1 迁移文档写明它就是被**改名**为 `@lucide/vue`（证据见 `research/lucide-package-audit.md` §1）。按原方向做等于把 5 个文件挪到弃用包、再删掉唯一在维护的那个。用户已确认改为反向迁移（2026-09-18）。

## Confirmed Facts（实测，详见 research/lucide-package-audit.md）

- 迁移面：`lucide-vue-next` 31 个文件；`@lucide/vue` 5 个文件（`ui/dialog/*`、`ui/dropdown-menu/*`，shadcn 生成）；共 57 个图标值 + 1 个类型
- 57 个图标名在新包中全部可解析，无需替换成不同图标；其中 4 个是改名后的 alias：`Home`→`House`、`Loader2`→`LoaderCircle`、`Filter`→`Funnel`、`BarChart3`→`ChartColumn`
- 类型无缺口：`LucideIcon` 在新包以 `export type { IconNode, LucideIcon, LucideProps };`（d.ts 末行）正常导出，`types/ui.ts` 只需换包名。**规划期曾判定其未导出，是错的**——检测方法用 `export\s*\{` 正则，匹配不到 `export type {`；实现阶段以 tsc 探针证伪（见 research §4）
- 图形：55/57 图标节点数组与旧包逐字节一致，仅 `book-open`、`calendar-days` 有官方重绘；4 个 canonical 改名**不带来任何图形变化**，因为旧包同样以 `house`/`loader-circle`/`funnel`/`chart-column` 为 canonical 模块、旧名只是它的 alias
- 默认 `strokeWidth` 两包同为 2，不存在整体描边变细的回归
- peer `vue >= 3.0.1`，项目 3.5.29 满足；新包 `sideEffects: false` 且按图标拆模块，tree-shaking 能力持平
- `out/` 构建产物里的旧包字样已被 gitignore，非依赖来源
- 规范文档 `.trellis/spec/frontend/quality-guidelines.md:59` 的示例仍写着 `from 'lucide-vue-next'`

## Requirements

- R1 renderer 侧不再存在对 `lucide-vue-next` 的任何 import（含 `import type`）。
- R2 迁移后统一使用 canonical 图标名（`House`/`LoaderCircle`/`Funnel`/`ChartColumn`），不依赖 alias 兼容层；alias 属上游可移除的兼容名，用它虽改动面更小，但会把下一次大版本断裂留到未来。
- R3 `types/ui.ts` 的 `icon` 字段契约保持可用：路由表与侧栏仍能传入图标组件，模板动态组件与 prop 校验行为不变，且通过类型检查。
- R4 图形变化被限定并可解释：除 `BookOpen`（`DictionaryManager.vue:25`、`WordDetailPopup.vue:70`）与 `CalendarDays`（`SongListPanel.vue:226`）采用官方新图形外，其余图标呈现与迁移前一致。
- R5 `apps/desktop/package.json` 移除 `lucide-vue-next`，`@lucide/vue` 成为唯一图标依赖，`pnpm-lock.yaml` 无该包残留，且 lockfile 变更范围只含图标包。
- R6 `@lucide/vue` 版本锁定 `^1.32.0` 不变。理由：1.32.0→1.47.0 之间另有 2 个在用图标（`Table2`、`VolumeX`）被重绘、1 个（`BookMarked`）无法自动比对，混在一个提交里无法区分视觉差异来自换包还是换版本。
- R7 规范与文档同步：更新 `.trellis/spec/frontend/quality-guidelines.md:59` 示例为 `@lucide/vue`；按 AGENTS.md 依赖变更口径新增 `change-log/0.28.0.md`。
- R8 `packages/*` 不受影响：核心包原本就不引用图标库，可在 Node 下独立运行的边界不变。

## Acceptance Criteria

- [ ] `grep -rn "lucide-vue-next" apps/desktop/src` 无输出；`grep -rn "lucide-vue-next" . --exclude-dir=node_modules --exclude-dir=out` 仅剩历史 change-log 与归档任务的记述性文字
- [ ] `apps/desktop/package.json` 与 `pnpm-lock.yaml` 均不再解析出 `lucide-vue-next`；`git diff pnpm-lock.yaml` 的改动包仅涉及 lucide
- [ ] `pnpm typecheck` 通过；`pnpm --filter @okashi/desktop build` 通过
- [ ] `pnpm lint` 通过，改动文件无未使用/未定义 import 告警
- [ ] 渲染产物体积与迁移前基线（`out/renderer/assets/index-*.js` = 1,210,002 B）同量级，无图标库重复打包导致的明显增长
- [ ] 启动桌面端逐项冒烟，图标无缺失方块：侧栏 9 项导航（含首页 `House`、歌词统计 `ChartColumn`）、底部播放条、全屏播放标题栏、歌词面板、搜索面板、歌单卡片、单词统计页（筛选 `Funnel` + 两处加载中 `LoaderCircle`）、五十音、分词页（`Table2` 与加载中 `LoaderCircle`）、词典管理、单词详情浮窗、歌曲列表排序菜单、设置面板、Anki 弹窗、队列面板
- [ ] 打开一次 Dialog 与一次 DropdownMenu（原本走 `@lucide/vue` 的 5 个组件）确认未被影响
- [ ] `BookOpen`、`CalendarDays` 两处新图形经人眼确认可接受（与相邻图标风格一致、无错位）
- [ ] `.trellis/spec/frontend/quality-guidelines.md` 与 `change-log/0.28.0.md` 已更新

## Out of Scope

- 升级 `@lucide/vue` 到 1.47.0（R6 明确延后，另开任务并单独跑几何比对）
- 图标以外的依赖整理、shadcn-vue 组件重写
- 自建 SVG 图标体系或引入第二图标源
- 播放器/歌词既有行为改动（ADR-0026 播放互斥逻辑与本任务无关）

## Decisions（已定）

- 迁移方向：`lucide-vue-next` → `@lucide/vue`，弃用包删除（用户确认）
- 版本：锁 `^1.32.0`，不在本次升级（用户确认）
- 命名：改用 canonical 名而非 alias（R2）
- `types/ui.ts`：无类型缺口，仅把 `import type { LucideIcon }` 的来源换成 `@lucide/vue`（design.md D3 已按此简化）

## Risks / Deferred

- 风险 1：批量改 import 时误伤同前缀标识符（如字符串 `'Home'` 出现在 `PlayerProgressBar.vue:183` 的键盘按键判断、注释里的 "Filter out …" 见 `songLibraryService.ts:439`）。约束：改名只作用于 import 具名与图标使用点，不做起词全局替换。
- 风险 2：`pnpm install` 顺带刷新无关 lockfile 条目 → 由 R5 的 diff 范围检查兜住。
- 延后：升级到 1.47.0（需重跑几何比对并核对 `VolumeX`/`Table2`/`BookMarked`）。
