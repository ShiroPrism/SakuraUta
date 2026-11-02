# 工程级 Agent 开发流程优化：AGENTS.md 瘦身与项目级验证 skill

## Goal

把「每次都加载」的 Agent 上下文收敛为真正的硬约束与路由，把程序性验证清单下沉到按需加载的项目级验证 skill，恢复并加固 reka-ui 组件复用规则，并用可判定的门禁防止规则再次无声丢失。全程不改业务行为、不改 Trellis 内部。

## Context

- `apps/desktop/AGENTS.md` 已膨胀到约一万余 token（待盘点确认），其中「验证重点」占大头：大量模块级回归清单被无条件注入每次会话，按 Anthropic 官方口径会稀释注意力、降低对真正硬约束的遵循度。
- 考古结论（`research/reka-ui-archaeology.md`）：**「优先复用 reka-ui 组件」规则从未在 AGENTS / spec 中存在过**；现存 `apps/desktop/AGENTS.md:53` 的 shadcn-vue 规则自 2026-08-28 起一直活着。真正消失的是 `DESIGN.md` 的 `## 7. 组件规范`，被 `03a0697`（2026-10-28，impeccable schema 迁移）刻意重写删除。因此本次动作是**补强并契约化**，不是恢复丢失原文。
- 三份 AGENTS.md（root / `apps/desktop` / `packages`）存在重复：核心边界、常用命令、验证要求多处转述；文档维护纪律本身要求「本文件只放全仓硬约束与入口」，但桌面端文件已明显越界。
- 官方与社区已有成熟结论（调研摘要落盘 `research/`）：
  - Claude Code 官方建议 `CLAUDE.md` 控制在 200 行以内；每一行都在每次任务中消耗注意力，被忽略的规则加粗强调也没用。
  - Anthropic：程序性内容放 skill，路径相关规则放带 `paths:` 过滤的规则文件，架构与文件布局不必写进常驻上下文。
  - Anthropic Agent Skills：三级加载（metadata ~100 token 常驻 → SKILL.md 触发时加载 → `references/` 按需），SKILL.md 建议 <500 行；硬不变量应落到 hooks / 门禁而不是散文。
  - 独立 verifier 需要证据：命令与其输出、截图或实测数值；「测试全绿」本身不构成证据。
  - 社区（HumanLayer）：根文件 60 行以内、300 行上限；风格规则应进 linter；`file:line` 引用优于复制摘录。
- 现有项目资产可复用：`.trellis/spec/frontend/*` 已承载组件/composable/目录契约；`tests/check-architecture.mjs` 已有 `GATES` 与 `arch-gate:allow-*` 豁免机制；根 `package.json` 已有一批 `check:*` 命令。

## Scope

### In

1. 三份 AGENTS.md 按四层分流重构：AGENTS=硬约束 + 路由；验证程序=项目级 skill；详细契约=`.trellis/spec/`；背景/权衡/事故=ADR / change-log。
2. 把 `apps/desktop/AGENTS.md`「验证重点」及相关回归清单抽成单一项目级验证 skill（`SKILL.md` + 按域 `references/`），面向子 agent 执行。
3. 补强 UI 组件复用规则：独立前端契约文档 + AGENTS 一行硬约束 + 可判定门禁子集 + 验证 skill 的 UI 检查项（不恢复已废弃的 `DESIGN.md §7`）。
4. 给三份 AGENTS.md 设 token 预算并交付前后对比数据；每条被移走的内容保留可发现路由。
5. 官方 / 社区调研摘要落盘任务 `research/`；形成长期约定时补 ADR。
6. change-log 记录本次工程流程变化。

### Out

- 不改任何业务代码行为、渲染逻辑、API / IPC / schema。
- 不改 `.trellis/workflow.md`、Trellis 脚本、模板与 `trellis-check` 角色（保持 Trellis 可升级）。
- 不重写历史 ADR / change-log / 归档任务。
- 不引入第二套 Markdown 格式化工具或新的文档目录体系。
- 不为浏览器模式新增产品能力或第二实现。
- 不删除任何仍属「每次必须知道」的硬约束（只迁移表达位置，不降低约束力）。

## Requirements

### R1 四层内容架构

- 根 `AGENTS.md`：只保留全仓硬约束（架构边界、依赖方向、环境定位、命名纪律、验证底线）、命令入口、文档路由表。
- `apps/desktop/AGENTS.md`：保留桌面端不可推导的边界（目录 ownership、传输边界、worker 约束）、命令、一行验证路由；模块回归清单移入 skill references。
- `packages/AGENTS.md`：保留包级硬约束与验收底线；详细回归项移入 skill references。
- 每条被移走的内容必须在原文件留一行路由（文件 + 小节），保证从 AGENTS.md 一次跳转可达。
- 文档维护纪律（「本文件只放全仓硬约束与入口」）在重构后必须自洽。

### R2 token 预算

- 目标（估算口径：CJK 字符 ×1.0 + 英文单词 ×1.3，任务 `research/` 记录原始计数）：
  - 根 `AGENTS.md` ≤ 1.5k token
  - `apps/desktop/AGENTS.md` ≤ 3k token
  - `packages/AGENTS.md` ≤ 1k token
- 交付前后逐文件、逐章节对比表；超标章节必须说明为什么必须常驻。
- 若某个章节无法在不丢信息的前提下压到预算内，优先迁移到 skill / spec，而不是删减语义。

### R3 项目级验证 skill

- 位置：`.agents/skills/<skill-name>/`，`SKILL.md` + `references/`；遵循 Agent Skills 规范（frontmatter `name` / `description`，SKILL.md <500 行，references 一层深）。
- **入库**：`.agents/skills/` 当前被 `.gitignore` 忽略；必须加窄例外，只跟踪本 skill 目录（链式放行），其余上游 skill 继续忽略；`git check-ignore -v` 必须不再命中本 skill，`git status` 不得带出其他 `.agents` 内容。
- `SKILL.md` 只写通用协议：何时触发、环境准备、证据标准（命令 + 输出 / 截图 / 实测数值）、子 agent 派遣与回报格式、按改动域选择 reference 的规则。
- `references/` 按域拆分并覆盖现有验证重点（域清单以盘点结果为准，至少包含：播放/队列、歌词/全屏面板、窗口状态、索引/worker、搜索召回、Anki、TTS/插曲、外部歌单导入、在线歌单、分词词典、UI/app shell）。
- 面向子 agent 设计：主 agent 派遣 `trellis-check` 时附带 skill 路径与改动域；子 agent 只加载相关 reference，产出「通过/失败 + 证据」报告。
- 主 agent 也可直接使用；不得与 Trellis 通用 check 步骤冲突或重复其职责。
- skill 内所有聚合命令必须实际执行（输出 `Scope: N of M` / 各包 Done / 测试数）；`No projects matched` 或 0 tests 视为失败，不得判 PASS。
- skill 内不得写入会过期的实现细节副本；引用 `file:line` / ADR / change-log，而不是复制大段代码。

### R4 UI 组件复用规则补强与防丢失

- 事实基线：`components/ui/*` 是 shadcn-vue 封装（底层 reka-ui）；现存规则 `apps/desktop/AGENTS.md:53` 过弱且未点名原语。本次把它升级为契约：
  - 新交互控件先复用 `components/ui/*`；缺 variant 用 CVA / Tailwind 扩展，不 fork、不手写等价控件；
  - `components/ui/*` 未覆盖时，用 reka-ui 原语组合，保持键盘 / 焦点 / ARIA；
  - 均不可行才自建，必须在 PR / change-log 记录理由；
  - 样式走 Tailwind + token，不新增全局样式文件；图标只用 `@lucide/vue`。
- 落点：独立前端契约 `.trellis/spec/frontend/ui-component-contract.md`，AGENTS.md 只留一行硬约束 + 链接；验证 skill 增加 `ui-components.md` 检查项。
- 可机械判定的部分进入门禁：禁止第二 UI 组件库、图标库唯一性等，挂到 `pnpm check:architecture` 的 `GATES`；判不了的（「优先自定义样式而非重造组件」）留给契约与验证 skill。
- 不恢复已废弃的 `DESIGN.md §7`；考古结论留在 `research/reka-ui-archaeology.md`，change-log 留一句可追溯说明。

### R5 与 Trellis 的关系

- 不修改 `.trellis/workflow.md`、`.trellis/scripts/`、Trellis 模板与 `trellis-check` 定义。
- 项目知识可以新增到 `.trellis/spec/frontend/`（项目契约层），但不改动 Trellis 管理的模板文件。
- AGENTS.md 与任务 `implement.md` 负责引用验证 skill；派遣子 agent 时由提示词携带 skill 路径。

### R6 调研与文档

- 调研摘要（官方 + 社区、含来源 URL）落盘任务 `research/`；可执行结论进入 AGENTS / skill / 契约。
- 补 ADR-0053 记录四层架构、skill 入库与验证派遣约定，并在根 AGENTS.md 文档索引登记。
- 新建 change-log 条目记录本次变化；不修改历史 change-log。

### R7 相邻指令面收口

- **删除** tracked 的 `.github/instructions/desktop-renderer.instructions.md` 与 `search-core.instructions.md`：规则由根 / 桌面 AGENTS + project-verify skill 承担，不保留第二真相；路径级 `applyTo` 能力随文件删除而放弃（用户明确接受）。
- `.trellis/spec/frontend/index.md` 中指向 AGENTS「验证重点」的引用改为指向 skill references；Guidelines Index 登记新 UI 契约。
- 全仓检索 `验证重点` / 失效 AGENTS 指针，消除断链。

## Acceptance Criteria

- [x] AC1 三份 AGENTS.md 均达到 R2 预算；前后对比表（逐文件 + 逐章节）落盘 `research/`。
- [x] AC2 无内容丢失：建立「原文位置 → 新位置」映射表；每条被移走的规则在新位置可全文检索到，AGENTS.md 留有路由。
- [x] AC3 验证 skill 通过规范自检（frontmatter、description 触发词、SKILL.md 行数、references 一层深），并用真实子 agent 对一个小改动回放验证，产出带命令输出/实测证据的报告。
- [x] AC4 reka-ui 契约文档存在且被 AGENTS.md 链接；新增的可判定门禁全绿；验证 skill 的 UI 检查项引用该契约。
- [x] AC5 `pnpm check:architecture` 全绿；确认本仓不存在 markdown format/check 命令（Prettier 忽略 `*.md`），本次不引入第二格式化器。
- [x] AC6 调研摘要含来源 URL 并落盘 `research/`；ADR 必要性已做结论（需要则已补，不需要则记录理由）。
- [x] AC7 `git diff` 可验证未改动 `.trellis/workflow.md`、`.trellis/scripts/` 与业务代码行为。
- [x] AC8 change-log 已记录（工程流程变化 + 验证结果）。
- [x] AC9 抽查 AGENTS.md 中保留的命令与路径全部有效（命令存在于 package.json / 脚本文件存在）。
- [x] AC10 相邻指令面收口：两个 `.github/instructions/*.md` 已删除；`.trellis/spec/frontend/index.md` 无失效「验证重点」引用；全仓无断链。
- [x] AC11 skill 入库：`git check-ignore -v` 不再命中 `.agents/skills/<name>/**`；`git status` 只带出该 skill，不夹带其他 `.agents` 内容。

## Constraints

- 产品名 `SakuraUta` 与内部技术名 `okashi` 的分离规则不得随重构改动。
- 环境定位（Electron 桌面壳是唯一产品运行目标）等既有硬约束原文语义不得弱化。
- 不新增「outputs/」式平行目录；调研产物放任务 `research/`。
- skill 放 `.agents/skills/`，不新建第二套技能目录。
- 文档改动需符合仓库 Markdown 格式约定；不引入第二格式化器。
- 所有验证类检查（「应当失败」类）使用临时夹具，不拿真实曲库根当输入。

## Notes

- 本次风险不在「删文字」，而在「无声丢规则」与「skill 触发不到」。AC2 的映射表与 AC3 的真实回放是主要对冲。
- 预算口径以盘点脚本为准；不同 tokenizer 估算会有偏差，报告中注明口径即可，不追求绝对数值。
- 若盘点发现 `apps/desktop/AGENTS.md` 中某些验证项其实属于「每次都必须知道」的硬约束（而非程序性清单），应留在 AGENTS，不得机械迁移。
