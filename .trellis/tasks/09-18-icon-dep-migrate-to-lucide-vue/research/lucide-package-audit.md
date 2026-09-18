# @lucide/vue 换包可行性审计（实测证据）

审计时间：2026-09-18 · 环境：`apps/desktop` `vue 3.5.29`，已装 `@lucide/vue 1.32.0` / `lucide-vue-next 1.0.0`

## 1. 两个包的关系

| 证据 | 结论 |
|---|---|
| `npm view lucide-vue-next deprecated` → `Package deprecated. Please use @lucide/vue instead.`（同见 `pnpm-lock.yaml:2563`） | 旧包已被官方弃用 |
| lucide.dev/guide/version-1："`lucide-vue-next` package has been renamed to `@lucide/vue`" | 二者是同一包的先后名字，不是两个并行方案 |
| 两包 `package.json` repository 目录分别为 `packages/lucide-vue-next` 与 `packages/vue` | 官方源码位置迁移 |
| `npm view @lucide/vue version` → `1.47.0` | 现行包仍在活跃发版 |

## 2. 引用分布（迁移面）

- `lucide-vue-next`：31 个文件（renderer 组件/视图/`router.ts`/`types/ui.ts`）
- `@lucide/vue`：5 个文件，全部是 shadcn-vue 生成物
  - `ui/dialog/DialogContent.vue:4`、`ui/dialog/DialogScrollContent.vue:4`
  - `ui/dropdown-menu/DropdownMenuCheckboxItem.vue:4`、`DropdownMenuRadioItem.vue:4`、`DropdownMenuSubTrigger.vue:4`
- 用到的图标值 57 个 + 类型 1 个（`LucideIcon`），无同名冲突
- `apps/desktop/out/**` 里的 `lucide-vue-next` 字样属构建产物，`.gitignore:3` 已忽略 `out/`

## 3. 名字兼容性：全部可用

`@lucide/vue` 的 d.ts 导出层保留了旧名 alias。本任务用到的 57 个名字逐个解析后，全部命中，含 4 个"看起来已改名"的：

| 旧名（项目在用） | canonical 名 | 出现位置 |
|---|---|---|
| `Home` | `House` | `router.ts:3`（import）、`router.ts:25`（`icon: Home`） |
| `Loader2` | `LoaderCircle` | `WordStatsView.vue:53,104`、`TokenizerView.vue:58` 模板 + 两处 import |
| `Filter` | `Funnel` | `WordStatsView.vue:24` 模板 + `:145` import |
| `BarChart3` | `ChartColumn` | `router.ts:3,29` |

其余 53 个在两包中是同一名字。alias 属兼容层（lucide.dev/guide/vue/advanced/aliased-names），上游随时可在 majors 中移除，故迁移时改用 canonical 名更耐用。

## 4. `LucideIcon` 类型：初始误判，实现阶段已纠正

- `types/ui.ts:2` `import type { LucideIcon } from 'lucide-vue-next'`，`:30` 用作 `icon: LucideIcon`
- **本审计最初结论「新包未导出该类型」是错的**。错因：检测脚本用 `export\s*\{` 正则扫导出块，而该 d.ts 的类型导出写成独立的 `export type { IconNode, LucideIcon, LucideProps };`（末行），前缀 `type` 使正则漏匹配；`export type LucideIcon` 这种行内写法确实不存在
- 复核（直接读文件末行）：1.32.0 → `export type { IconNode, LucideIcon, LucideProps };`；1.47.0 → `export type { IconNode, LucideIcon, LucideIconData, LucideIconNode, LucideProps };`。包 `package.json` 的 `typings` 指向该 d.ts 且无 `exports` 限制映射
- 交叉验证：用项目自己的 `apps/desktop/tsconfig.json` 跑 tsc 探针，从 `@lucide/vue` 导入 `LucideIcon`/`LucideProps`/`IconNode` 类型检查通过（exit 0）；把名字换成不存在的成员则报 `TS2305: Module '"@lucide/vue"' has no exported member ...`，证明通过不是假阴性
- 结论：这一处与其它文件一样只是换包名，无需本地派生类型（design.md D3 已同步简化）

教训（写进方法论）：判断「包是否导出某符号」不能只靠 `export {` 正则，必须同时覆盖 `export type {`、`export interface`、`export declare`，或直接以 tsc/运行期探针为准。

## 5. 图形兼容性：换包几乎零视觉变化

方法：解析两包 `dist/esm/icons/<kebab>.{js,mjs}` 中 `createLucideIcon(...)` 的节点数组（括号配平取最长数组，归一化空白与键引号后比较 JSON）。

- `lucide-vue-next 1.0.0` vs `@lucide/vue 1.32.0`：本任务用到的 57 个图标中 **55 个节点数组完全一致**，2 个有变
  - `book-open`：书脊由 `M12 7v14` 改为 `M12 5v16`，封面路径整体重绘（圆角/接缝变化）→ 影响 `DictionaryManager.vue:25`、`WordDetailPopup.vue:70`
  - `calendar-days`：顶部突刺 `v4`→`v3`、横杠 `y=10`→`y=9`、勾点行 14/18→13/17（整体上移 1 单位）→ 影响 `SongListPanel.vue:226`
- 描边：新包 `strokeWidth: contextStrokeWidth = 2`，与旧包默认一致，不会整体变细
- 4 个 canonical 改名**不带来图形变化**：旧包 `dist/esm/icons/` 里同样存在 `house.js`/`loader-circle.js`/`funnel.js`/`chart-column.js`，即 `Home`/`Loader2`/`Filter`/`BarChart3` 在**两个包里都是同一 canonical 图标的 alias**，改名只动符号不动像素
- 新包额外提供 `setLucideProps` / `useLucideProps`（全局/局部默认 props），本任务不使用

## 6. 版本漂移：1.32.0 → 1.47.0 的代价

方法：两版 d.ts 各自内嵌的 `@preview data:image/svg+xml;base64` 解码后比对（1.32.0 解析出 1769 个预览）。

- 本任务用到的图标：54 个不变，2 个有变（`Table2`、`VolumeX`），1 个预览数据取不到（`BookMarked`，需另行确认）
- `VolumeX` 在 `PlayerControls.vue` 静音态、`Table2` 在 `TokenizerView.vue`，均为高频可见图标
- 因此本次锁定 1.32.0，升级另开任务（用户决策，2026-09-18）

## 7. 其他约束

- peer `vue >= 3.0.1`，项目 3.5.29 满足；`sideEffects: false` 且按图标拆模块，Vite 侧 tree-shaking 能力与旧包相同
- `components.json:19` `"iconLibrary": "lucide"` 不需改；shadcn-vue 注册表现在生成的就是 `@lucide/vue` import，统一到新包后新增组件不再需要手改 import
- 规范文档 `.trellis/spec/frontend/quality-guidelines.md:59` 的示例仍写着 `from 'lucide-vue-next'`，需同步更新（该示例用 `PlayIcon` 等 suffixed 别名，新包同样导出）
- 版本记录口径：仓库以 `change-log/<版本>.md` 为准（最新 `0.27.1`），`package.json` 的 version 字段（root `0.9.3` / desktop `0.13.0`）历史提交中不随版本变动

## 8. 复现命令

```bash
# 弃用状态
npm view lucide-vue-next deprecated && npm view @lucide/vue version
# 引用分布
grep -rn "lucide-vue-next" apps/desktop/src | wc -l
# 几何比对：解析 dist/esm/icons 节点数组 / d.ts base64 预览（本次审计用脚本见本节描述）
```
