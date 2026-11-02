# Design — 工程级 Agent 开发流程优化

> 上游：`prd.md`、`research/agents-inventory.md`、`research/reka-ui-archaeology.md`、`research/external-practices.md`。
> 本文只写技术设计与取舍；执行顺序见 `implement.md`。

## 1. 设计原则

1. **常驻上下文只放不可推导的事实**：硬约束、命令、路由表；架构说明、实现细节、回归清单不常驻。
2. **程序性内容按需加载**：验证协议与模块清单进 skill，靠 `description` 触发 + AGENTS 一行路由。
3. **单一真相**：同一规则只在一个地方定义；其余位置只留指针，不复制正文。
4. **可判定者进 gates**：能机械检查的规则写成 `check:*`，判不了的留给契约 + 验证 skill。
5. **不动业务与 Trellis**：不改运行时代码、API、schema；不改 `.trellis/workflow.md`、脚本与模板。

## 2. 目标结构（四层）

| 层 | 载体 | 内容 | 加载时机 |
| --- | --- | --- | --- |
| 常驻 | 三份 `AGENTS.md` | 硬约束、命令、一行路由 | 每次会话 |
| 程序 | `.agents/skills/project-verify/` | 验证协议 + 按域 references | 触发时 / 子 agent 派遣时 |
| 契约 | `.trellis/spec/**` | 组件、composable、目录、UI 原语、歌词 sidecar 等 | 按需 |
| 背景 | `docs/adr/**`、`change-log/**`、任务 `research/**` | 权衡、事故、调研、历史 | 按需 |

路由方向：`AGENTS.md` →（一行）→ skill / spec / ADR；三者之间可互相引用，但不得回引 AGENTS 中已移走的正文。

## 3. 体积账本

估算口径：CJK（含全角标点）×1.0 + ASCII 单词 ×1.3（与 `research/agents-inventory.md` 一致）。

| 文件 | 现状 | 目标 | 主要动作 |
| --- | ---: | ---: | --- |
| 根 `AGENTS.md` | 3,405 | ≤1,500 | 合并改动入口表；文档维护只留规则；验证要求留底线 + skill 路由 |
| `apps/desktop/AGENTS.md` | 8,424 | ≤3,000 | 验证重点 6,796 → 路由 ~280 + skill references |
| `packages/AGENTS.md` | 2,276 | ≤1,000 | 包职责压缩；验证重点 847 → 路由 ~120 |
| 合计 | 14,105 | ≤5,500 | — |

预算由 `tests/check-agents-budget.mjs` 长期守门（新增 `pnpm check:agents-budget`）：超预算即失败，并提示「把明细移到 skill / spec」。这是本次新增的防回归机制。

## 4. 文件级设计

### 4.1 根 `AGENTS.md`（3,405 → ≤1,500）

| 章节 | 处置 |
| --- | --- |
| 标题 / 产品名与内部名 | 保留硬规则，删重复解释（约 166 → 110） |
| 作用域 | 压缩为一句话（67 → 25） |
| 核心边界 | 保留全部硬约束（378 → 280），只删展开性说明 |
| 架构收敛四条边界 | 保留四条决策与 2026-10-03 修订要点，理由交给 ADR-0038（484 → 260） |
| 两条防复发元规则 | 保留（223 → 120） |
| 改动入口表 | 18 行按主题合并为 8 组（索引族 / 媒体 / 搜索 / 导入·在线歌单 / 播放·TTS / UI·歌词 / 包契约 / 环境），每组一行指向主文档（382 → 140） |
| 仓库结构 | 每类目录一行（227 → 100） |
| 常用命令 | 保留（152 → 110） |
| 验证要求 | 只留通用底线 + `project-verify` 路由 + 打包态索引回归提醒（286 → 130） |
| 文档索引 | 增加 skill、`doc-and-artifact-placement.md`、ADR-0053（106 → 80） |
| 文档维护 | 只留规则条目；举例、事故、理由迁到新 guide（934 → 160） |

新增 `.trellis/spec/guides/doc-and-artifact-placement.md`：承接从「文档维护」迁出的详细说明（outputs/ 退役、tests vs scripts 分工、命名语义、临时脚本纪律、判断标准与入口、包内放置原则）。

### 4.2 `apps/desktop/AGENTS.md`（8,424 → ≤3,000）

| 章节 | 处置 |
| --- | --- |
| 标题 / 产品名 | 产品名规则由根文件承担；此处只留一行「见根 AGENTS」（112 → 60） |
| 目标与边界 | 保留（179 → 150） |
| 与 Trellis Spec 的分工 | 合并进「目标与边界」一句话（59 → 40） |
| 目录结构 | 保留 ownership 与依赖方向；服务枚举压缩，细节留在 ADR / spec（610 → 500） |
| 新增 main 子模块约束 | 保留 worker 入口注册、依赖顺序、门禁指针（290 → 240） |
| 本地约定 | UI 规则改为一行硬约束 + 契约链接；其余保留（234 → 200） |
| 常用命令 | 保留（42 → 40） |
| **验证重点** | **6,796 → ~280**：通用冒烟 + 按域路由表 + 三条不可忘记的硬提醒（打包态索引回归、改 main/preload 重启、临时夹具），其余全部进 skill references |
| 文档索引 / 文档维护 | 删除，由根文件承担（104 → 0） |

「验证重点」路由段形态：

```markdown
## 验证重点

- 通用：`pnpm --filter @okashi/desktop build`，并验证启动 / 搜索 / 点击播放 / 歌词联动。
- 按改动域加载 `.agents/skills/project-verify/` 的对应 reference（索引/worker、搜索、播放/歌词、外壳/窗口、TTS、分词词典、导入、在线歌单、Anki、UI）。
- 三条不可忘记：① 改索引族 / worker 必须在**打包产物**上跑增量 + 重建 + 取消重建；② 改 `main/**` 或 preload 后必须重启 dev 应用；③ 校验类验证一律用临时夹具目录。
- 完整回归项与证据标准见 skill；不要把它们复制回本文件。
```

### 4.3 `packages/AGENTS.md`（2,276 → ≤1,000）

| 章节 | 处置 |
| --- | --- |
| 标题 / 包版本纪律 | 保留（76 → 60） |
| 目标与边界 | 保留硬约束（170 → 140） |
| 与 Trellis Spec 的分工 | 合并（46 → 0） |
| 包职责 | 每包 1–2 行；`core` 入口分层、`pos-taxonomy` 双谓词等硬规则保留（547 → 320） |
| 常用命令 | 保留（26 → 25） |
| 变更要求 | 保留包级规则；删与根文件重复的通用项（444 → 220） |
| **验证重点** | **847 → ~130**：`typecheck` / `test` / CLI 冒烟底线 + `references/packages.md` 路由 |
| 文档索引 / 文档维护 | 压缩为两行（121 → 20） |

### 4.4 验证 skill：`.agents/skills/project-verify/`

```
project-verify/
├── SKILL.md
└── references/
    ├── desktop-smoke.md
    ├── desktop-playback.md
    ├── desktop-shell.md
    ├── desktop-index.md
    ├── desktop-search.md
    ├── desktop-anki.md
    ├── desktop-tts.md
    ├── desktop-tokenizer.md
    ├── desktop-import.md
    ├── desktop-online-playlist.md
    ├── packages.md
    └── ui-components.md
```

**SKILL.md（<500 行）** 只写协议：

1. 触发：改完 `apps/desktop/**` 或 `packages/**`、合并前自检、用户说「验证 / 回归 / 自测 / check」、Trellis check 子 agent 被派遣。
2. 取 diff：`git diff --name-only` + `git status`。
3. 按路径映射到 reference（表见下）。
4. 只加载命中的 reference（一层深）。
5. 跑静态门禁矩阵。
6. 跑 reference 里的实机 / 专项检查；不能执行的标 `BLOCKED` 并给出精确步骤，不得标 `PASS`。
7. 产出证据报告（固定表头：检查项 / 结果 / 证据 / 备注）。
8. 子 agent 派遣契约：提示词首行 `Active task: <path>`，附 skill 路径与改动域；禁止 commit；只允许修 lint/类型级机械问题，设计与行为问题只报告。
9. 不重复 `trellis-check` 的通用职责（lint / typecheck / spec 合规），只补本仓模块级验证。

**路径 → reference 映射表**（SKILL.md 内）：

| 改动路径 | reference |
| --- | --- |
| 任意 desktop 改动 | `desktop-smoke.md` |
| `renderer/**` 播放 / 歌词 / 队列 / 影子 / 视频 / 音量 / 译文 | `desktop-playback.md` |
| `main/index.ts`、`preload/**`、`windows/**`、`App.vue`、shell composables、路由 | `desktop-shell.md` |
| `services/{libraryIndexer,indexTaskRunner,indexDb}.ts`、`workers/**` | `desktop-index.md` |
| `services/{searchRuntime,searchEngine}.ts`、`packages/search/**`、`packages/jp-nlp/**` | `desktop-search.md` |
| `anki*` | `desktop-anki.md` |
| `tts*`、`useTts*`、插曲 owner | `desktop-tts.md` |
| `tokenizer*`、`dictionary*`、`useTokenizer*` | `desktop-tokenizer.md` |
| `importService.ts`、`packages/music-import/**`、`/api/import/*` | `desktop-import.md` |
| `remote*`、`/api/remote-*`、在线歌单 UI | `desktop-online-playlist.md` |
| `packages/**` | `packages.md`（+ 对应 desktop 域） |
| `components/ui/**`、依赖清单、图标 | `ui-components.md` |

**静态门禁矩阵**（SKILL.md 内，命令必须逐字可执行）：

> ⚠️ 聚合命令必须显示 `Scope: N of M` / 实际执行数；`No projects matched` 或 0 tests 视为 FAIL。root `typecheck` / `test` / `build` 的目录过滤在 pnpm 10.5.2 下曾空转，2026-11-02 已修为 `--filter "@okashi/*"`。

| 场景 | 命令 |
| --- | --- |
| 任意改动 | `pnpm check:architecture` |
| `packages/**` | `pnpm typecheck` + `pnpm test` |
| desktop | `pnpm --filter @okashi/desktop build` |
| 搜索 / 召回 | `pnpm check:search-recall` |
| App shell | `pnpm check:app-shell` |
| 窗口状态 | `pnpm check:window-state` |
| Renderer 单测 | `pnpm check:renderer` |
| 打包 / 索引族 | `pnpm package:desktop` + `pnpm check:packaged-desktop` |
| 导入 | `pnpm probe:import -- --url <歌单>`（默认 dry-run） |
| 文档改动 | `pnpm check:agents-budget` |

**references 内容来源（逐字迁移，不改写）**：

| reference | 来源 |
| --- | --- |
| `desktop-smoke.md` | `apps/desktop/AGENTS.md:68`、`:72` |
| `desktop-playback.md` | `:78`、`:82`、`:93`、`:94`、`:95`、`:96`、`:97` |
| `desktop-shell.md` | `:74`、`:79`、`:80`、`:81` |
| `desktop-index.md` | `:69`、`:70`、`:71`、`:73`、`:83`、`:84` |
| `desktop-search.md` | `:75`、`:76` |
| `desktop-anki.md` | `:77` |
| `desktop-tts.md` | `:88` |
| `desktop-tokenizer.md` | `:85`、`:86`、`:87`、`:89`、`:90`、`:91`、`:92` |
| `desktop-import.md` | `:99` |
| `desktop-online-playlist.md` | `:100` |
| `packages.md` | `packages/AGENTS.md:62-75` |
| `ui-components.md` | 新写：UI 契约的检查项（键盘 / 焦点 / ARIA / 原语复用 / 图标） |

迁移规则：每份 reference 顶部加「来源：<file>:<lines>（YYYY-MM-DD 迁出）；本文件是该域验证的事实源」。迁移后这些 reference 就是事实源，后续变更改 reference + change-log，不再回写 AGENTS 正文。

### 4.5 UI 组件契约：`.trellis/spec/frontend/ui-component-contract.md`

内容：

- **层级**：`apps/desktop/src/renderer/components/ui/*` 是 shadcn-vue 生成的原语封装，底层 `reka-ui`；业务组件组合它们，不重造已覆盖的 dialog / select / tabs / scroll-area 等交互。
- **新增控件**：先查 `ui/` → 缺 variant 用 CVA / Tailwind 扩展 → 原语未覆盖则用 reka-ui 组合（保留键盘 / 焦点 / ARIA）→ 都不可行才自建，并在 PR / change-log 记录理由。
- **样式**：Tailwind + 设计 token；不新增全局样式文件；文字颜色显式声明（引 `component-guidelines.md`）。
- **图标 / 库**：只用 `@lucide/vue`；禁 emoji 图标；禁第二 UI 库。
- **验证**：交互控件必须过键盘 / 焦点 / ARIA 检查；细节见 skill `references/ui-components.md`。
- **历史注记**：2026-11-02 考古确认 reka-ui 版规则从未存在；本文把 `apps/desktop/AGENTS.md:53` 的 shadcn-vue 规则升级为可执行契约（`research/reka-ui-archaeology.md`）。

同步：

- `.trellis/spec/frontend/index.md` Guidelines Index 增加本文件；Key Invariants 增加一条「交互控件先复用 `components/ui/*`」。
- `apps/desktop/AGENTS.md` 本地约定改为一行 + 链接。
- `.github/instructions/desktop-renderer.instructions.md` UI 小节指向本契约。
- `DESIGN.md:143` 的 Dialog 说明保留，并与契约互链（只加一行指针，不改既有内容）。

### 4.6 门禁设计

**新增 `ui-stack-single` gate**（挂进 `tests/check-architecture.mjs` 的 `GATES`，随 `pnpm check:architecture` 执行）：

- 扫描 root / `apps/*` / `packages/*` 的 `package.json` 依赖与 devDependencies。
- 禁止的 UI 库：`element-plus`、`element-ui`、`vuetify`、`naive-ui`、`ant-design-vue`、`primevue`、`@headlessui/vue`、`radix-vue`、`@radix-ui/*`、`@mantine/*`、`quasar`、`bootstrap-vue`。
- 允许：`reka-ui`（直接依赖）、shadcn-vue 生态（CVA / clsx / tailwind-merge）。
- 图标库：只允许 `@lucide/vue`；检出 `@heroicons/vue`、`@tabler/icons-vue`、`@fortawesome/*`、`vue-feather-icons` 等即失败。
- 失败信息必须指向 `ui-component-contract.md` 与允许清单。
- 不做「裸原生控件」门禁：误报率高，且 `ui/` 只覆盖 10 类原语；该条留在契约 + 验证 skill 的人工检查。

**新增 `check:agents-budget`**（`tests/check-agents-budget.mjs`）：

- 读取三份 AGENTS.md，按固定口径估算 token 并对比预算（1500 / 3000 / 1000）。
- 打印逐文件与逐章节表；超限退出码 1，提示「把明细移到 skill / spec，不要删硬约束」。
- 不并入 `check:architecture`（架构门禁不混文档预算）；在根 AGENTS「验证要求」中登记为文档改动必跑。

### 4.7 `.gitignore` 窄例外

在文件末尾追加（顺序不可调换）：

```gitignore
# 项目级验证 skill 入库；其余 .agents 内容继续忽略
!.agents/
.agents/*
!.agents/skills/
.agents/skills/*
!.agents/skills/project-verify/
!.agents/skills/project-verify/**
```

验证三件事：

1. `git check-ignore -v .agents/skills/project-verify/SKILL.md` → 无输出。
2. `git check-ignore -v .agents/skills/trellis-check/SKILL.md` → 仍命中 `.agents/`。
3. `git status --porcelain .agents` → 只出现 `project-verify/**`。

风险：skill 安装器（`skills-lock.json` 生态）升级时可能清理未登记目录；ADR-0053 记录本 skill 为本地自研、不在 lock 中，安装器运行后需复核。

### 4.8 相邻指令面收口

- **删除** `.github/instructions/desktop-renderer.instructions.md` 与 `search-core.instructions.md`：它们与 AGENTS / skill 重复，保留会形成第二真相；Copilot 的路径级 `applyTo` 作用域随之放弃（用户明确接受）。规则由根 / 桌面 AGENTS + `project-verify` 承担。
- `.trellis/spec/frontend/index.md`：
  - `Pre-Development Checklist` 第 20–21 行的「baseline query sets in ... 验证重点」改为指向 `.agents/skills/project-verify/references/desktop-search.md` 与 `packages.md`。
  - Guidelines Index 增加 `ui-component-contract.md`。
- 全仓 `grep -rn "验证重点" --include=*.md`，逐条确认无断链。

### 4.9 ADR / change-log / 版本

- `docs/adr/0053-agent-context-layering.md`：四层架构、skill 入库、验证派遣、UI 契约补强、拒绝的方案。
- `change-log/<next-patch>.md`：工程流程变化、体积前后、验证结果、已知边界（skill 不在 skills-lock）。
- 版本：按仓库纪律做 **patch** bump（root + `apps/desktop/package.json`），因为无运行时行为变化。

## 5. 信息保留机制（防「无声丢规则」）

1. **先迁移后改写**：Stage 0 用 `git show HEAD:<file>` 快照原始三份 AGENTS.md；先按行区间逐字切出 references，再改 AGENTS。
2. **迁移映射表**：`research/content-migration-map.md` 记录「原文位置（文件:行）→ 新位置（文件#小节）→ 处置（逐字 / 压缩 / 删除理由）」。
3. **自动存在性检查**：一次性脚本（`scripts/` 内，验后删除）把原文每条验证 bullet 规范化（去空白 / CRLF）后，在三份新文档 + 全部 references 中做子串匹配；未命中的必须人工标注为「压缩」并写明语义去向。
4. **体积报告**：`research/token-report.md` 记录前 / 后逐文件、逐章节数字。
5. **预算门禁**：`check:agents-budget` 防止再次膨胀。

## 6. 验证与派遣

- 主 agent：用户要求验证 / 合并前 → 读 SKILL.md → 按 diff 加载 references → 执行并自检。
- 子 agent：主 agent 用固定模板派遣（`Active task` 首行 + skill 路径 + 改动文件 + 允许的检查范围），要求返回证据表；子 agent 禁止 commit。
- 证据标准：命令 + 退出码 + 关键输出；UI 用 DOM / computed style / 截图路径；进程类用 PID 实测；`BLOCKED` 必须写清无法执行的原因与精确人工步骤。
- 独立评审：实现者（主 agent）不复用自己刚跑过的结论作为唯一证据；最终验收由独立 check 子 agent 回放一次。

## 7. 风险与回滚

| 风险 | 对冲 | 回滚 |
| --- | --- | --- |
| 迁移时丢文本 | 先迁移后改写 + 映射表 + 自动存在性检查 | 从 Stage 0 快照恢复单个文件 |
| skill 触发不到 | 强触发 description + AGENTS 路由 + spec index 指针 + 真实子 agent 回放 | 调整 description / 路由 |
| 预算门禁误伤 | 失败信息给出迁移指引；预算只对三份 AGENTS | 回退门禁脚本与脚本入口 |
| `.gitignore` 链式规则误放行 | 三条 `git check-ignore` / `git status` 验证 | 回退 `.gitignore` 追加块 |
| skill 安装器清理 | ADR 记录；安装器运行后复核 | 从 git 恢复 skill |
| 删除 Copilot instructions | 规则仍可从根 AGENTS / skill 读取；用户明确接受失去路径级作用域 | 从 git 恢复文件 |
| Markdown 无格式化器 | 保持「一段一行」风格，人工审阅 | — |

## 8. 备选方案（已拒绝）

- **按模块嵌套 AGENTS.md**：在该目录下工作时仍全量加载，且会新增 30 份文件；不解决根级 6.8k。
- **每域一个 skill**：触发词互相竞争、发现成本高；单 skill + references 符合 Anthropic 三级披露。
- **只放 `.trellis/spec/`**：spec 是查阅型契约，没有执行协议、证据标准与子 agent 派遣语义。
- **跟踪整个 `.agents/`**：22.9 MB（含 impeccable 二进制）进仓库，噪声过大。
- **恢复 `DESIGN.md §7`**：该节被刻意迁移重写，恢复会与现行 impeccable schema 冲突。
- **改 Trellis workflow 强制验证**：升级冲突，且项目知识与框架职责应分离。

## 9. 验收映射

| AC | 验证方式 |
| --- | --- |
| AC1 预算 | `pnpm check:agents-budget` + `research/token-report.md` |
| AC2 无丢失 | 自动存在性检查 + `research/content-migration-map.md` 人工复核 |
| AC3 skill | 规范自检 + 独立子 agent 回放（真实 diff + 证据报告） |
| AC4 UI 契约 | 文件存在 + AGENTS 链接 + `pnpm check:architecture` 的新 gate 绿 |
| AC5 门禁 | `pnpm check:architecture`；确认无 markdown 检查命令 |
| AC6 调研 | `research/external-practices.md` + ADR-0053 |
| AC7 不动 Trellis / 业务 | `git diff --stat` 白名单审查 |
| AC8 change-log | 新文件存在且含前后对比 |
| AC9 命令 / 路径有效 | 抽查脚本与 `package.json` |
| AC10 相邻指令面 | 两个 instructions 文件已删除 + grep 无断链 |
| AC11 skill 入库 | 三条 git 命令验证 |
