# 退役 outputs 目录：工具与检查脚本归位、资料迁 doc

## Goal

把 `outputs/` 从仓库**当前树**里退役：里面的东西按职责归位（工具 → `scripts/`、可复用的检查 →
根 `tests/`、档案与审计 → `docs/`、纯垃圾 → 删除），随后从索引移除并 gitignore，最后同步所有
引用它的文档与记忆。

**用户价值**：`outputs/` 已经变成第二个"什么都能往里扔"的平行体系 —— 它既不是源码、也不是规范、
更不是测试，却长期承载回归入口（`probe-*`）、工具（`run-eslint.mjs`）、事故档案、审计报告、
截图与日志。结果是：① 文档引用悬空（已连续丢失 `probe-13` / `probe-14` / `cdp-eval` 三份）；
② 换台机器就废的脚本被当成"回归入口"写进 `AGENTS.md`；③ 提交历史被时点性产物污染。

## Background（已确认的现状）

### `outputs/` 当前 14 项（12 跟踪 + 2 gitignored 日志）

| 文件 | 真实身份 | 本次去向（建议） |
| --- | --- | --- |
| `run-eslint.mjs` | **在用工具**：本机 `npx eslint` 被 `wsl.exe` 拦截失效，用 ESLint Node API 兜底 | `scripts/run-eslint.mjs` |
| `cdp-shot.mjs` | CDP 截图兜底工具 | `scripts/cdp-shot.mjs` |
| `probe-15-alist-network-drive-scan.mjs` | 环境强相关探针（硬编码 `Y:\夸克网盘\…`） | `tests/video-subtitle-pairing-check.mjs`，**参数化** |
| `git-incident-2026-09-14.md` | **事故档案**（仓库仅存的一份，且被 `resource/git-sync-2026-09-18.md` 引用） | `docs/incident-2026-09-14-git-history-loss.md` |
| `video-naming-debt-audit-2026-09-19.md` | 命名债审计（ADR-0030 的输入） | `docs/` |
| `video-naming-refactor-plan-2026-09-19.md` | 命名债重构计划（ADR-0030 的输入） | `docs/` |
| `verify-corpus-revision.mts` | 一次性验收（ADR-0018 引用 2 次） | `scripts/`（保留可重跑） |
| `verify-lyric-text.mts` | 一次性验收（ADR-0017 口径对比） | `scripts/` |
| `verify-batch-a.mjs` / `verify-batch-b.mjs` | 历史批次验收（0.30.0 迁移 M1–M4） | `scripts/`（保留可重跑） |
| `desktop-player-ui-update-summary.md` | 时点性总结，无引用 | 删 |
| `electron-view.png` | 时点性截图 | 删 |
| `probe-15-run.log` / `probe-15-oldbehavior.log` | 运行时日志（已 gitignore） | 删 |

### 引用 `outputs/` 的位置（决定"文档同步"的实际范围）

| 类别 | 文件 | 处置 |
| --- | --- | --- |
| **产品代码** | `apps/desktop/src/renderer/composables/useWindowControls.ts:16`（注释里引 `probe-14`） | 改为不含路径的表述 |
| **活文档** | `AGENTS.md`、`apps/desktop/AGENTS.md`、`.trellis/spec/guides/index.md:78` | 改路径 / 改表述 |
| **规范文档** | `docs/adr/0018-*.md`（2 处）、`docs/adr/0030-*.md`（1 处） | 改路径 |
| **当版日志** | `change-log/0.32.3.md`（多处） | 改路径 + 在 0.32.4 记录本次迁移 |
| **构建/工具配置** | `.gitignore`（待加 `outputs/`）、`.husky/pre-commit`（注释里陈述事故） | 见 R1 / R10 |
| **历史文档（不改）** | `change-log/0.17.4 / 0.22.0 / 0.27.0 / 0.32.0–0.32.2`、`.trellis/workspace/makeinu/journal-1.md`、`.workbuddy/memory/2026-*.md` 日志、`resource/git-sync-2026-09-18.md` | **保留原样**（记录当时事实） |
| **活记忆** | `.workbuddy/memory/MEMORY.md`、`MEMORY-verification.md`、`MEMORY-schema.md` | 改路径 + 记新纪律 |

### 已确认的环境事实

- 根目录 `tests/` **是空目录**，且 `pnpm test` = `pnpm -r --filter ./packages/* run test` → **不会跑到根 `tests/`**。
- `.gitignore` 用 `outputs/*.log|png` 忽略部分产物，其余 `outputs/*` 被跟踪。
- `.husky/` 被 `.gitignore:12` 的 `.*/` 忽略 → 钩子配置**从未入库**。

## Requirements

- **R1 目录退役**：`outputs/` 在迁移完成后**不再存在于当前树**，并在 `.gitignore` 中登记为忽略，
  后续新增产物不会再被误跟踪。
- **R2 不重写 history**：本次**只做当前树移除**（`git rm -r --cached outputs` + gitignore）。
  **明确不做** `git filter-repo` / rebase / 任何抹除历史的操作 —— 理由见 `design.md`。
- **R3 工具归位**：`run-eslint.mjs`、`cdp-shot.mjs` 迁到 `scripts/`（仓库已有该目录），
  内容与调用方式保持可用；`MEMORY-verification.md` 等引用同步改路径。
- **R4 检查脚本环境无关化**：`probe-15-alist-network-drive-scan.mjs` 迁到根 `tests/`，并重构为**参数化**：
  - `--root <path>`：对该真实视频根跑 `scanLibrary` 并断言（保留原能力）
  - **不带参数**：用 `mkdtemp` 自造合成夹具（`.mkv` + `.scjp.ass` + `.tcjp.ass`）跑通同一套断言
    → **任何机器、任何环境都能跑**，不依赖任何固定路径
  - 退出码：`0` 全过 / `1` 断言失败 / `2` 用法错误；`--help` 打印用法
- **R5 根 `tests/` 必须可执行**：在根 `package.json` 增加明确入口（如
  `"check:subtitle-pairing": "node tests/video-subtitle-pairing-check.mjs"`），并在文档里写清
  「根 `tests/` 是**手工跑的参数化检查**，不是 `pnpm test` 的一部分」。
- **R6 档案与审计迁移**：事故档案 + 命名债审计/计划迁到 `docs/`（它们是 ADR 的输入或仓库级史料），
  迁后原引用（`docs/adr/0030`、`resource/git-sync-2026-09-18.md`）改到新路径。
- **R7 垃圾删除**：`desktop-player-ui-update-summary.md`、`electron-view.png`、两个 `.log` 删除。
- **R8 文档与记忆同步**：上表「产品代码 / 活文档 / 规范文档 / 当版日志 / 活记忆」全部改到新路径；
  **历史文档与历史日志保持原样**（不篡改历史）。
- **R9 新增变更日志**：新建 `change-log/0.32.4.md`（目录治理 → 按仓库惯例只提修订号），
  记录分拣表、迁移映射、以及「为什么不做历史重写」。
- **R10 与提交钩子的交互**：`.husky/pre-commit` 已在本机改为 `lint-staged --no-stash`
  （⚠️ `.husky/` 不入库）。本任务的提交必须在该配置下进行，**不得**用 `--no-verify` 绕过。
- **R11 回归**：迁移后 `pnpm test`、`pnpm typecheck`、`pnpm --filter @okashi/desktop build` 全绿；
  根 `tests/` 的参数化检查在**无参数模式**下必须通过 —— 这是"环境无关"的证明。

## Acceptance Criteria

- [ ] **AC1** `outputs/` 不在当前树中，`git status` 干净；`.gitignore` 含 `outputs/`。
- [ ] **AC2** `node tests/video-subtitle-pairing-check.mjs`（**无参数**）在任何机器上退出码 0，
      并打印「已用合成夹具验证」；带 `--root <真实根>` 时仍能复现修复前的对照。
- [ ] **AC3** `node tests/video-subtitle-pairing-check.mjs --help` 打印用法；未知参数退出码 2。
- [ ] **AC4** `scripts/run-eslint.mjs`、`scripts/cdp-shot.mjs` 存在且可运行（前者对某文件跑一次 exit 0）。
- [ ] **AC5** `docs/` 下存在事故档案与两份命名债文档，且 `docs/adr/0030` 与 `resource/git-sync-2026-09-18.md`
      的引用指向新路径且**文件真实存在**（无悬空引用）。
- [ ] **AC6** 全仓 `grep -r "outputs/"`（排除历史文档与历史日志）**0 命中**；
      并有一条产物核对证明所有"活文档引用"都指向实际存在的文件。
- [ ] **AC7** `pnpm test` / `pnpm typecheck` / `pnpm --filter @okashi/desktop build` 全绿。
- [ ] **AC8** `change-log/0.32.4.md` 存在，含完整分拣与迁移映射表。

## Out of Scope

- **重写 git 历史**（`git filter-repo` 等）—— 见 `design.md` 的风险论证；如确需，另立任务并先做完整 `.git` 备份。
- 给 `apps/desktop` 补 renderer 侧 `node:test` 框架（ADR-0018 提到的长期方向）—— 本任务只做"迁址 + 参数化"。
- 重新设计 `scripts/` 的整体结构（只把迁入的两个工具放进去）。
- 修改任何产品行为 —— 本次为**目录治理 + 脚本迁址，零行为变更**。

## Key Decisions

| 决策 | 选择 | 备选与否决理由 |
| --- | --- | --- |
| 历史一次性验收脚本（`verify-batch-a/b`、`verify-corpus-revision`、`verify-lyric-text`） | **全部迁 `scripts/` 保留** | 它们是 `docs/adr/0017` / `0018` / `0030` 引用的**实测证据载体**，删掉会让 ADR 的结论只剩文字、不可复现；代价仅是 `scripts/` 多 4 个文件 |
| `outputs/` 的移除深度 | **只做当前树移除**（`git rm -r` + gitignore），**不重写历史** | 逐字执行「从整个提交历史删除」= `git filter-repo` 重写全部 commit，需要重放 `refs` 覆盖 + `reflog expire` + `gc --prune=now` —— 而本仓库已被这套操作炸过一次（`outputs/git-incident-2026-09-14.md`：13 个提交对象永久丢失），且本环境命令超时打断是常态。历史里留有旧提交属**历史事实**，不影响日常 |
| 检查脚本的"环境无关"实现方式 | **参数化**：默认自造合成夹具，`--root <path>` 才接真实数据 | 真实盘探针无法真正"环境无关"（其价值就是读真实数据）；若改成只用合成夹具，就与 `packages/indexer/tests/` 的单测重复。参数化让"任何机器可跑"与"保留真实验证能力"同时成立 |
| 根 `tests/` 与 `packages/*/tests/` 的分工 | `packages/*/tests/` = 单测（`pnpm test` 自动跑）；根 `tests/` = **手工跑的参数化检查**（默认合成夹具自检） | `pnpm test` = `pnpm -r --filter ./packages/* run test`，**不会**跑到根 `tests/` —— 必须配 `package.json` 入口并在文档写明，否则它会变成下一个"死脚本"目录 |
| 旧口径对拍是否进脚本 | **不进** | 它是一次性取证（证明"探针抓得住该 bug"），方法与结论已固化在 `change-log/0.32.3.md`；为保留对拍而把旧逻辑抄回仓库得不偿失 |

## Blocking Open Questions

（空 —— 无阻塞项，可进入实现）

## Notes

- 保持 `prd.md` 只写需求、约束与验收；技术设计与风险论证放 `design.md`，执行清单放 `implement.md`。
