# ADR-0022: App.vue 组合根边界——状态下沉为 composable，不引入 Pinia

- 状态：已接受（2026-09-15）
- 相关：ADR-0011（工程债基线）、ADR-0014（设计令牌）、ADR-0018（曲库版本与派生缓存）、ADR-0021（vue-router 顶层导航）

## 背景

ADR-0021 把顶层页面路由化时明确了两件事：App.vue 仍是唯一 composition root，且不引入 Pinia。但那次没有规定"组合根里什么该留、什么不该留"，于是 App.vue 继续膨胀到 **1709 行**：

| 区块 | 行数 | 内容 |
| --- | --- | --- |
| `<template>` | 196 | shell 骨架 + NowPlayingOverlay 的 ~60 个 props、QueuePanel、AnkiCardModal |
| `<script setup>` | 1350 | 20 个 composable 的解构、UI 偏好读写与旧格式迁移、外观/背景、播放队列与游标、五十音单句影子播放、页面进入副作用、曲库变更刷新编排、215 行的 `viewBindings` 表、50+ 个模板别名 |
| `<style>` | 163 | `--ok-*` 设计令牌与全局兜底样式 |

问题不是"文件长"，而是三类不同职责被压在同一个作用域里：**状态所有者**（谁持有 ref）、**业务规则**（归一化、迁移、状态机、刷新时机）、**投影**（把 ref 拼成某个 View 的 props/事件）。三者混在一起时，任何一处改动都要在 1350 行里找位置，且 `.vue` 不参与 `tsc`，写错了没有工具兜底。

## 决策

### 1. 不引入 Pinia（本次评估结论）

结论：**不安装**。理由按分量排序：

1. **不减少概念数量。** 本工程的状态已经全部是 `ref` + 单一组合根，Pinia 只是把同一批 ref 搬进 store，reader 需要同时理解 store 与 composable 两套约定，净复杂度不降。
2. **会改变生命周期语义。** 当前所有状态随 App.vue 卸载销毁；store 一旦建立就跨组件存活。ADR-0018（派生缓存按曲库版本失效）、ADR-0019（调试页零副作用）、`provide/inject` 的音频状态都建立在"composable 内 ref + 显式订阅/退订"之上，引入 store 等于给这些约定换一个宿主，风险与收益不成比例。
3. **与 ADR-0021 的绑定表模式冲突。** View 目前通过 `v-bind` 收扁平 props；若状态进 store，要么所有 View 改成 `useXxxStore()`（第二事实源 + 十个文件全改），要么 store 只当 App 的容器（纯搬运）。两条路都不改善结构。
4. **依赖成本。** 新增一个运行时依赖与全局单例语义，换不来上面任何一条的改进。
5. **真正的痛点（文件过长、绑定表无类型检查、职责混杂）Pinia 一条也解决不了。**

重新评估的触发条件（满足其一再议）：出现**跨根组件**共享状态（多窗口、Web Worker、独立路由根）；或出现必须**跨会话持久**且不只属于 UI 偏好的领域状态。

### 2. 组合根只做四件事

App.vue 保留：**装配**（按依赖顺序创建各模块）、**模板绑定**（含 ref 解包，模板只解包顶层 ref）、**provide**（跨层级注入）、**挂载引导**（启动恢复顺序）。

任何"有名字的规则"不再允许新增在 App.vue：归一化、迁移、状态机、刷新时机、面板开关——一律落到 composable。判断标准：这段代码能否用一个 `useXxx` 命名？能则下沉。

> **修订注记（2026-10-21，0.52.1）**：`AudioPlayerStateKey` / `AudioPlayerActionsKey` 及其两段
> `provide` 已从 App.vue 与 `types/ui.ts` 删除（全仓无 `inject` 消费者）。组合根职责因此收敛为
> **装配 / 模板绑定 / 挂载引导** 三项；实际数据流仍是 `useViewBindings` 的显式 props 投影。
> 若将来改 view 级 inject 供数，属于新的架构决策，不复用这两个旧 key。

### 3. 绑定表迁出为 TypeScript 模块

`viewBindings` 的 switch 移入 `composables/useViewBindings.ts`，按子系统分组接收上下文（`nav` / `search` / `lyrics` / `gojuuon` / … / `shell`）。数据流与 ADR-0021 完全一致（composable → 绑定表 → props → View），变化只有两点：

- 绑定表成为 `.ts` 模块，**重新进入 `tsc` 的检查范围**——本次即由它复现了 0.21.0 引入的 `kanaGrid` 缺陷（见"后果"）。
- 上下文分组即所有权表达，App.vue 的调用点读起来就是一张接线图。

绑定表本身没有消解：消解它需要改成 view 级供数（十个 View 的 props 契约全部重写），与本任务"行为零变化"的目标冲突，显式留作后续债务。

### 4. 所有权就地修正（三处）

拆分时顺带把三处"组合根代管别人的状态/资源"改回所属模块，行为等价：

| 原位置 | 现象 | 修正 |
| --- | --- | --- |
| App.vue 的全局 `pointerdown`/`keydown` | 代管歌词右键菜单的关闭 | 监听移入 `useLyricsDisplay`（菜单状态与菜单元素的所有者） |
| App.vue 的 `onBeforeUnmount` 调 `clearHideLyricScrollTimer()` | 定时器归 `useLyricsTimeline` | 移入该模块自己的 `onBeforeUnmount` |
| App.vue 的 `onBeforeUnmount` 调 `stopRebuildPolling()` | 与 `useSettings` 内已有的 `onBeforeUnmount` 重复 | 删除组合根里的重复调用 |

### 5. 设计令牌不迁出

`<style>` 中的 `--ok-*` 令牌保留在 App.vue：`DESIGN.md`、ADR-0014、`styles/globals.css` 的注释与 `apps/desktop/AGENTS.md`（"不要重新引入新的全局样式文件"）都以 App.vue 为归属地。若将来要迁，正确做法是整体迁入既有的 `globals.css`（保持 unlayered，避免被 Tailwind `@layer utilities` 反超），并同步上述四处文档——属于独立任务，本次不做，原因是本任务的验收标准是"样式表现完全不变"。

## 后果

### 正面

- App.vue 1709 → 861 行（-50%），其中 163 行是设计令牌、~180 行是 shell 模板；script 只剩装配、接线、投影与引导。
- 每个模块 ~30–300 行、单一职责、可单独 `tsc` 检查，命名即职责（`usePlaybackQueue` / `useUiPreferences` / `useDerivedDataRefresh` / `useTokenizationSync` …）。
- **发现并修复 0.21.0 引入的缺陷**：绑定表在迁移时给静态数组 `GOJUUON_GRID` 误加了 `.value`，五十音图整页收到 `undefined`（`v-for` 渲染空）且触发"缺少必填 prop"警告。绑定表进入 `.ts` 后由 `tsc` 直接复现——这正是"投影层应可被类型检查"的直接收益。
- 消掉一份重复实现：有效歌词时间（偏移累加）原在 App.vue 与 `useLyricsTimeline` 各有一份，现统一走 `useLyricsTimeline.getEffectiveLyricTime`。

### 负面 / 需要接受

- **创建顺序即依赖顺序**成为 App.vue 的显式约定（先创建的模块把 ref 交给后创建的）。跨模块且互相引用的三处（队列游标 ← → 播放器、搜索完成 → 队列替换、影子播放 → 面板可见性）用运行时回调解耦，读代码时必须知道"回调在交互时才执行"。
- 组合根出现"模板绑定"段落：模板只解包顶层 ref，嵌在对象里的 ref 必须提到顶层，否则传下去的是 Ref 对象。这是 Vue 模板语义，不是可以靠封装绕开的。
- 模块数量增加（composable 21 → 33），跳转成本从"在一个文件里滚动"变成"跨文件查定义"。回本条件是模块命名准确。

### 遗留债务（不在本任务修）

- `viewBindings` 仍是手写映射表，且 View 侧 `defineProps` 未与绑定表做交叉校验（漏字段仍是运行时问题）。消解路径见决策 3。
- ~~`provide(AudioPlayerStateKey / AudioPlayerActionsKey)` 目前没有任何 inject 消费者~~ —— 已于 0.52.1 删除，组合根不再提供音频注入面。
- ~~`useWordStats` 自带第二份词典弹窗实现（ADR-0019 已记录的债务）~~ —— 已于 0.52.1 迁入 `useWordDetailPopup`。
- `useSongList.parseSongId` 与 `utils/songId.parseSongIdFallback` 语义近似但兜底串不同，未合并。

## 备选方案与为何否决

| 方案 | 否决原因 |
| --- | --- |
| 引入 Pinia 承载全局状态 | 见决策 1：不减少概念、改动生命周期语义、与绑定表模式冲突 |
| 一个 View 一个绑定 builder 文件 | 拆分后每个文件只有 ~20 行且共享同一份上下文类型，文件数翻十倍换来的是跳转成本，不是清晰度 |
| 把 `viewBindings` 换成 view 级供数 / inject | 十个 View 的 props 契约全部重写，违背"行为与交互完全不变"的验收标准；留给后续专门任务 |
| 把 `<style>` 迁到 `styles/theme.css` | 违反 `apps/desktop/AGENTS.md` 的全局样式约束，且与 DESIGN.md/globals.css 的归属描述冲突；样式零变化优先 |
| 把 NowPlayingOverlay 的 ~60 个 props 改成 inject | 组件 API 大改，收益是模板变短，风险是行为变化，不属本次范围 |
