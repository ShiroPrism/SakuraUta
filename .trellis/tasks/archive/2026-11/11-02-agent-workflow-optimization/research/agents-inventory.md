# 盘点：AGENTS 资产、体积、重复与验证基础设施

> 盘点时间：2026-11-02。token 估算口径：CJK（含全角标点）×1.0 + ASCII 单词 ×1.3；CRLF。原始字节/字符/行数一并记录，便于复核。

## 1. 受版本控制的 Agent 指令文件

| 文件 | Bytes | 行数 | CJK | ASCII words | 估算 token |
| --- | ---: | ---: | ---: | ---: | ---: |
| `AGENTS.md`（根） | 14,174 | 115 | 2,924 | 370 | **3,405** |
| `apps/desktop/AGENTS.md` | 35,539 | 111 | 7,258 | 897 | **8,424** |
| `packages/AGENTS.md` | 9,481 | 86 | 1,939 | 259 | **2,276** |
| 合计 | 59,194 | 312 | 12,121 | 1,526 | **14,105** |

仓库中不存在 `CLAUDE.md` / `GEMINI.md` / `.cursorrules` / `.cursor/` / `.claude/` / `.gemini/` / 嵌套 `AGENTS.md`。

其他 agent 指令面：

- 已跟踪：`.github/instructions/desktop-renderer.instructions.md`（3,468 B，`applyTo: apps/desktop/src/renderer/**`）、`.github/instructions/search-core.instructions.md`（3,075 B，`applyTo: packages/{search,jp-nlp,indexer}/src/**`）、`.github/agents/Plan.agent.md`。
- 未跟踪（Trellis / 工具生成）：`.github/copilot-instructions.md`、`.github/agents/{trellis-*}.agent.md`、`.qoder/**`、`.codex/**`、`.trae/**`、`.codebuddy/**`、`.agent/**` 等。

## 2. 逐章节体积

### 根 `AGENTS.md`

| 行 | 章节 | 估算 token |
| --- | --- | ---: |
| 1–9 | 标题 / 产品名与内部名 / ADR-0047 | 166 |
| 10–15 | 作用域 | 67 |
| 16–25 | 核心边界（全仓硬约束） | 378 |
| 26–32 | 架构收敛后的四条边界（ADR-0038） | 484 |
| 33–39 | 两条防复发元规则 | 223 |
| 40–60 | 改动入口（18 行表） | 382 |
| 61–70 | 仓库结构 | 227 |
| 71–84 | 常用命令 | 152 |
| 85–93 | 验证要求（通用） | 286 |
| 94–102 | 文档索引 | 106 |
| 103–116 | 文档维护 | **934** |

### `apps/desktop/AGENTS.md`

| 行 | 章节 | 估算 token |
| --- | --- | ---: |
| 1–8 | 标题 / 产品名 | 112 |
| 9–17 | 目标与边界 | 179 |
| 18–25 | 与 Trellis Spec 的分工 | 59 |
| 26–40 | 目录结构（src/） | 610 |
| 41–47 | 新增 main/ 子模块时的约束 | 290 |
| 48–56 | 本地约定 | 234 |
| 57–65 | 常用命令 | 42 |
| **66–101** | **验证重点（30 条）** | **6,796（占本文件 80.7%，占三份合计 48.2%）** |
| 102–108 | 文档索引 | 46 |
| 109–112 | 文档维护 | 58 |

桌面端「验证重点」逐条主题（L68–L100）已整理为域映射，见 `design.md` 的 reference 拆分表。

### `packages/AGENTS.md`

| 行 | 章节 | 估算 token |
| --- | --- | ---: |
| 1–7 | 标题 / 包版本纪律 | 76 |
| 8–16 | 目标与边界 | 170 |
| 17–22 | 与 Trellis Spec 的分工 | 46 |
| 23–37 | 包职责 | 547 |
| 38–48 | 常用命令 | 26 |
| 49–59 | 变更要求 | 444 |
| **60–75** | **验证重点（13 条）** | **847（36.9%）** |
| 76–82 | 文档索引 | 43 |
| 83–87 | 文档维护 | 78 |

验证类内容合计 **7,929 token = 三份合计的 56.2%**；抽取目标明确。

## 3. 跨文件重复（节选）

- 产品名 / 内部技术名块：`AGENTS.md:6-8`、`apps/desktop/AGENTS.md:5-7`、`packages/AGENTS.md:5-6`（近乎逐字）。
- `packages/*` 不得依赖 Electron / UI：`AGENTS.md:18`、`packages/AGENTS.md:13`。
- `@okashi/cli` 非运行时依赖：`AGENTS.md:19`、`packages/AGENTS.md:11-12`。
- `check:architecture` + `arch-gate:allow-*` + 「批次完成后删除豁免收网」：`AGENTS.md:76,87`、`apps/desktop/AGENTS.md:45,99-100`。
- `check:search-recall`：6 处；召回词表与跨语言词表各在 desktop / packages 重复一次。
- 重建提醒：`AGENTS.md:90`、`apps/desktop/AGENTS.md:84`、`packages/AGENTS.md:51`。
- `pnpm build` 后再做桌面端运行时验证：`AGENTS.md:88`、`packages/AGENTS.md:52,74`。
- 临时夹具目录纪律：`AGENTS.md:92`、`apps/desktop/AGENTS.md:73,99`。
- `dev:desktop:browser` 定位：`AGENTS.md:21,81`、`apps/desktop/AGENTS.md:61,72`。
- 整节重复：三份的 `## 文档索引`、`## 文档维护`；desktop / packages 的 `## 与 Trellis Spec 的分工`。

跨面重复：`.github/instructions/desktop-renderer.instructions.md:35-39` 与 `:37-39` 重复验证词表；`.github/instructions/search-core.instructions.md:27-32` 重复 packages 验证底线。

## 4. 现有 skill 与验证基础设施

- `.agents/skills/` 共 17 个 skill；**无项目级验证 skill**。
- 最接近的通用件：`code-review-and-quality`（20 KB 多轴 review）、`trellis-check`（2.8 KB，只做 spec/lint/typecheck，不知道本仓 14 个 `check:*` 门禁）。
- `.trellis/agents/check.md`（2.5 KB）：channel 运行时 check agent，读任务产物 + `.trellis/spec/`，跑 lint/typecheck。
- 根 `package.json` 实际门禁：`check:architecture`、`check:search-recall`、`check:subtitle-pairing`、`check:playback-interlude`、`check:library-roots`、`check:theme-tokens`、`check:prototype-pages`、`check:lyrics-grammar`、`check:app-shell`、`check:packaged-desktop`、`check:window-state`、`check:corpus-revision`、`check:renderer`、`check:anon-playlist-import`。
  - ⚠️ `check:anon-playlist-import` 指向 `scripts/`，违反根 AGENTS 的 `tests/` 归属纪律（既有债，本次不修）。
  - 新验证 skill **不得**用 `tests/check-*.mjs` 通配推断门禁全集。

## 5. 关键约束与资产位置

- `.gitignore:14`（`.*/`）与 `:43`（`.agents/`）使 `.agents/skills/**` 默认不入库；已用 `git check-ignore -v .agents/skills/project-verify/SKILL.md` 验证命中 `.gitignore:43`。
- `.trellis/spec/frontend/index.md:20-21` 明确引用 `apps/desktop/AGENTS.md` / `packages/AGENTS.md` 的「验证重点」小节——瘦身后必须同步改指针，否则成为失效引用。
- Markdown 不被本仓 Prettier 管理：`.prettierignore` 含 `*.md`；根脚本**没有** `format:md` / `check:md`；无 markdownlint。不要引入第二套格式化器。
- 仓库 Markdown 风格：一个逻辑段/条目占一个物理行（常见超长行）、`-` 列表、表格、`⚠️` + 粗体；抽取的 reference 保持同样形状。
- `apps/desktop/AGENTS.md:97-98` 列表中间夹空行导致渲染断块（本次重写该节时自然消失）。
