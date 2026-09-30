# 架构收敛：索引执行模型 / 单一数据入口 / 业务通道归位

## Goal

把三处真实存在的边界混乱归位，并清偿 ADR-0011 的五个月悬空决议与其未结的 P0 债务：

1. **索引链路**：桌面端不再把 `@okashi/cli` 当内部 API 用 —— 索引在 worker_thread 内直调 `@okashi/indexer`，任务可取消、有终态、打包态可用（A-01/A-02/A-04/A-09）。
2. **数据入口**：desktop 侧 `new Database` 收敛到唯一入口，读路径只读、schema 收敛点唯一（A-07）。
3. **业务通道**：HTTP-first 落地为可执行决议，renderer 收敛到一个 api client，handler 退回 transport 职责（A-05/A-06）。

审计证据与问题编号见 [docs/architecture-audit-2026-09-29.md](../../../docs/architecture-audit-2026-09-29.md)；决策依据见 [ADR-0038](../../../docs/adr/0038-architecture-convergence.md)。

## Background

- ADR-0011（2026-08-08）已登记 F-02（打包产物 spawn `pnpm … cli`，resources 无 pnpm/CLI）与「renderer 与 backend 最终只保留一条数据通道」的决议；两条至今未兑现，且 F-06（契约多份拷贝）以新形态复发（搜索编排 CLI/桌面分叉）。
- 2026-09-29 只读审计确认：四个 pnpm spawn 点全在正常业务链路；索引库在 desktop 进程内有 8 个连接入口、2 处 handler 直接写库；HTTP 已实际成为主业务通道（≈40 路由）而 ADR-0011 的裁决仍悬空。
- 引导性事实：`core/schema-migration.ts:13-15` 与 `songLibraryService.ts:353-356` 记载的「desktop 不能依赖 indexer」理由已失效（三样依赖 desktop 早已直接依赖），因此 worker 方案零新增依赖。

## Requirements

- **R1（C1）** 索引族四条管线（index / rebuild / backfill-durations / enrich-tokens）全部经 worker_thread 执行，桌面端零 `pnpm`/CLI 子进程；保留结构化进度、可取消、有明确终态与错误。
- **R2（C1）** 打包态（`pnpm package:desktop` 产物）能完成一次增量索引与一次重建。
- **R3（C2）** `apps/desktop/src/main` 内 `new Database` 仅存在于唯一入口模块；读路径一律 readonly；schema 收敛/迁移只在该入口执行。
- **R4（C3）** 业务 API 只走 HTTP（媒体字节例外）；renderer 无「IPC or HTTP」二选一分支；`search` / `word-stats` 的 IPC 方法删除；同一业务响应的整形只有一份实现。
- **R5（C4）** `handlers/*` 不含业务规则、文件系统遍历与运行时状态写入；目录校验、重建编排、时长写入下沉；`rebuildProgress` 对外只读。
- **R6（C5）** `settings.json` 为唯一持久配置真相，env 降级为 override；CLI 能读 `settings.json`；默认值与优先级只有一份实现（`@okashi/core` 纯函数）。
- **R7（C6）** 搜索/词频失败不再静默降级为零命中/空结果，改为显式错误并让界面呈现。
- **R8（C0）** 决策、规则与门禁先落地：ADR-0038、AGENTS 条目、债务册标注、可 grep 的边界门禁。

## Non-goals

- 不改任何既有行为契约：播放四路互斥与插曲（ADR-0026/0031/0034）、字幕与句尾口径（ADR-0029/0032）、字幕译文与罗马音口径（ADR-0033）、TTS/VVM 策略（ADR-0037）、搜索语义与召回口径（ADR-0009/0010/0017）、曲库版本与派生缓存（ADR-0018/0035）。
- 不改 schema 标识符与既有命名债（ADR-0030）；不改 `songId` 身份设计；不引入通用 JobRegistry / 事件总线 / repository 抽象；不动 `packages/online-music/`。
- 不新增鉴权（HTTP 维持回环 + Origin 白名单）；不重构 renderer 组合根与路由（ADR-0021/0022）。

## Acceptance Criteria

- [ ] 父级总验收 A：`grep -rn "pnpm" apps/desktop/src/main` = 0；`grep -rn "spawn(" apps/desktop/src/main` = 0（纯注释命中需逐条说明）。
- [ ] 父级总验收 B：`grep -c "new Database" apps/desktop/src/main` 仅命中唯一入口模块（packages 侧各自自持，不在此门禁内）。
- [ ] 父级总验收 C：renderer 内 `window.okashi?.search` / `window.okashi?.wordStats` = 0；传输决策仅存在于 api client 一处。
- [ ] 父级总验收 D：`pnpm typecheck`、`pnpm test`、`pnpm --filter @okashi/desktop build`、`pnpm --filter @okashi/desktop test:renderer` 全绿。
- [ ] 父级总验收 E：搜索回归不变 —— `可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`；跨语言 `梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`。
- [ ] 父级总验收 F：`song_state` / `song_lyrics` / `lyric_tokens` 列名与行数口径不变（不重建真实库；用副本或夹具库演练）。
- [ ] 父级总验收 G：打包态（或 `pnpm deploy` 产物）完成一次增量索引 + 一次重建，且重建可取消。
- [ ] 父级总验收 H：四页实机走查 —— 搜索→点播→歌词联动、设置页保存并重建（含 409 语义与进度字段逐字不变）、分词调试页（零副作用）、TTS 朗读与插曲。

## 子任务映射

| 子任务 | 交付物 | 依赖 | 验收要点 |
|---|---|---|---|
| `09-29-contract-and-gates`（C0） | ADR-0038 定稿、AGENTS 条目、`docs/glossary.md` 债务标注、边界 grep 门禁脚本 | — | 门禁脚本在引入违规时失败；文档与 ADR 无悬空表述 |
| `09-29-index-in-worker`（C1） | 索引 worker 入口 + 任务句柄 + 删除四处 pnpm spawn + desktop 依赖 indexer | C0 | R1/R2 + 取消实测 + 索引结果与基线一致 |
| `09-29-single-db-entry`（C2） | `main/services/indexDb.ts` 唯一入口；6 类调用点收敛 | C0（可与 C1 并行） | R3 + 四条读路径实机回归 |
| `09-29-one-business-channel`（C3） | renderer api client；删除 7+ 处二分与 2 个 IPC 业务方法；wordStats 整形合一 | C0 | R4 + 搜索/五十音/词频/Anki 四页实机 |
| `09-29-handler-sink-task-state`（C4） | 目录校验下沉、重建编排下沉、`rebuildProgress` 只读、时长写入下沉 | C0（建议在 C1 后） | R5 + 设置页全流程 + 字段逐字比对 |
| `09-29-config-single-truth`（C5） | core 纯函数解析器；CLI 读 settings.json；默认值单一来源 | C1 | R6 + CLI 裸跑 rebuild 不再清索引 |
| `09-29-explicit-error-model`（C6） | search/wordStats 显式错误；界面错误态 | C3（呈现入口在 renderer） | R7 + 造错验证 |

## Constraints

- 根 AGENTS 硬约束不变：`packages/*` 必须可在 Node 下独立运行、可 CLI 调用、可单测；NLP 能力统一经 `@okashi/jp-nlp`；改索引后提醒 `pnpm dev:cli -- rebuild`（C1 之后该提醒的条件需同步修订）。
- 每批次独立可回滚：`git revert` 单批即可（C1 允许回退到 CLI 链路，CLI 子命令保留）。
- 不重建真实索引库做验证（数据是派生的，但 `duration_sec` 回填成本高）；必要演练一律用副本库。
- 执行顺序：C0 →（C1 与 C2 可并行）→ C3 → C4/C5/C6。父任务不启动，各子任务独立 `task.py start`。

## Notes

- 审计报告：[docs/architecture-audit-2026-09-29.md](../../../docs/architecture-audit-2026-09-29.md)
- 决策：[docs/adr/0038-architecture-convergence.md](../../../docs/adr/0038-architecture-convergence.md)
- 技术设计见本任务 `design.md`；C0/C1 的执行计划见各自子任务目录。