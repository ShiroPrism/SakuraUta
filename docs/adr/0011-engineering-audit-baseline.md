# ADR-0011: 工程健康审计基线与债务偿还顺序

- **Status:** Accepted（**债务状态已更新**：见下方修订注记）
- **Date:** 2026-08-08

> **修订注记（2026-09-30，ADR-0039）**：本文的附录/追加段落里写着 **F-02「仍未清偿」**，那是 2026-09-29 追加时的状态。F-02（打包产物仍 spawn pnpm、而 resources 中无 pnpm/CLI）**已于 0.37.0 的 C1 批次清偿** —— 索引族改为 worker_thread 内直调 `@okashi/indexer`，桌面端不再 spawn 任何 CLI 子进程（见 ADR-0038 决策 1、`change-log/0.37.0.md`、`docs/glossary.md` §索引任务句柄）。另外本文决策 3 的「IPC-first 或 HTTP-first 二选一」已被 ADR-0038 **细化**为 HTTP-first（不是反转）。正文按冻结纪律保留原样。

## Context

2026-08-08 以 Staff Engineer 视角对全仓做只读工程健康审计（基线 `main` @ `3dfe44b`）。审计前经 grilling 确认三项前提：

1. **范围**：全面均衡——desktop 壳与 IPC/安全、核心包边界与数据流、工程基建与依赖管理，三线并行深挖。
2. **产出位置**：审计主报告放工作区；本 ADR 与术语表增量沉淀进仓库 `docs/`，不修改任何代码。
3. **排序原则**：重构路线以「字幕搜索 / API 同步能低成本落地」为北极星，而非单纯的债务美学。

审计确认的四个顶级事实（完整论证与证据索引见主报告，此处只固化结论）：

- **F-01**：本地 backend（main-dev.ts :3001）绑定全部网卡 + CORS `*` + 零鉴权，renderer 绕过 IPC 直连 15 处 fetch 端点（另 3 处 URL 引用），其中 3 处写操作（时长回写/触发重建/词典切换）——全仓最大现实安全敞口。
- **F-02**：打包产物仍 spawn `pnpm --filter @okashi/cli`，而 resources 中无 pnpm/CLI——index/backfill/enrich/rebuild 四管线在发布版大概率静默失败；rebuild 还会清空全部歌曲时长。
- **F-03/F-04/F-06**：包入口与 dist 产物断裂（三个包 `main/bin` 指向不存在的文件）、schema 无版本无迁移（user_version=0、189 万行废弃 FTS 死表）、schema 知识与候选生成策略多份拷贝且 CLI/桌面端已分叉。
- **F-05**：零 lint、零 CI、4/6 包零测试，风险最高的 indexer（1086 行）零覆盖。

拷问中被否决的替代路线：

- **跳过质量网直接做字幕搜索/API 同步**：否决。无测试与迁移机制时动 schema 等于重复 0.9.0 enrich 污染事故的模式；且同步数据会被例行 rebuild 蒸发（数据层无"派生 vs 用户/外部"分层）。
- **先做大重构（拆 main-dev / 引 Pinia）再做基建**：否决。瘦身没有回归网保护属于高风险行为，必须先 Phase 1 再 Phase 5。
- **仅修窗口层 Electron 安全配置**：否决。窗口配置本就正确，敞口在 backend 网络面，修错位置。

## Decision

1. **采纳审计的 P0–P3 严重等级定义与 17 项问题清单**（F-01…F-17）作为债务基线；后续会话引用债务时以本 ADR 编号为准，清偿一项在 change-log 记录一项。
2. **采纳五阶段偿还顺序**：Phase 0 止血（backend 回环绑定/鉴权、双 lockfile、版本号对齐）→ Phase 1 最小质量网（CI + indexer/lyric-parser 测试 + ESLint/Prettier）→ Phase 2 契约统一（schema 单一权威 + user_version 迁移 runner、包入口修复、候选生成收敛进 search 包）→ Phase 3 媒体模型泛化（字幕搜索前置）→ Phase 4 同步就绪（API 同步前置）；Phase 5 壳层瘦身与 3–4 并行。
3. **固化两条架构决策**，作为后续实现的约束：
   - renderer 与 backend 之间最终只保留一条数据通道（IPC-first 或 HTTP-first 二选一，媒体流例外），双通道状态视为缺陷而非特性；
   - 数据表必须显式区分"派生表"（tokens，rebuild 可清）与"用户/外部数据表"（翻译、远端 id、同步水位，rebuild 必须保留）——这是 API 同步的准入条件。
4. **术语沉淀**：本次审计产生的共享词汇（双数据通道、rebuild 即迁移、静默降级、契约多份拷贝、考古层等）已追加进 `docs/glossary.md`「工程审计」节。

## Consequences

**预期优点：**

- 安全与发布一致性风险在约 1 天内解除（Phase 0 独立成立，不依赖任何后续阶段）。
- Phase 1–2 完成后，"改 schema"从勇敢行为变成常规操作，字幕搜索与 API 同步的前置成本各自收敛到约一周。
- 债务清单编号化后，人/AI 协作者都有共同的引用基线，避免重复发现。

**代价与风险：**

- Phase 0 的 backend 绑定/鉴权改动需要回归桌面端全链路（启动、搜索、播放、歌词联动），按 apps/desktop AGENTS.md 验证清单执行。
- Phase 2 修复包入口（tsconfig paths / dist 结构）会影响 tsx 直跑与 worker 产物路径，需同时验证 `dev:cli`、`dev:desktop` 与打包链路。
- 总投入估算 4–6 周（单人节奏）；若功能窗口紧迫，Phase 0–1 是不可压缩的最小集。

## 后续（2026-09-29）

2026-09-29 的只读架构审计（`docs/architecture-audit-2026-09-29.md`）复核本 ADR 登记的债务。**上文原样保留供追溯**，本节只追加状态（编号沿用上文）：

- **F-02 仍未清偿**：打包态 spawn 断裂仍在，现状位置是 `apps/desktop/src/main/services/libraryIndexer.ts` 的四个 spawn 点（`main-dev.ts` 已不存在）。清偿批次 **C1**（`.trellis/tasks/09-29-index-in-worker`）—— 改为 worker_thread 内直调 `@okashi/indexer`，CLI 退为开发/运维入口；门禁 `no-child-process` 盯住回归。引导性事实：当年「desktop 不能依赖 indexer」的理由已失效（`@okashi/jp-nlp` / `better-sqlite3` / `music-metadata` 本就在 main 中使用），见 ADR-0038 §背景。
- **决策 3（单通道）细化并定案**：定为 **HTTP-first**（媒体字节为唯一例外，IPC 只承载原生面与事件），执行批次 C3；原文「IPC-first 或 HTTP-first 二选一」的二选一已完成。见 ADR-0038 决策 3。
- **F-06（契约多份拷贝）以新形态复发**：搜索编排在 `packages/cli/src/cli.ts:210-320` 与 `apps/desktop/src/main/services/searchEngine.ts:114-220` 各一份且已分叉（审计 A-03）；由 C1（桌面端不再走 CLI）与 C5（配置/解析单一来源）收敛。
- **新增清偿批次**：C0（契约与边界门禁）、C2（索引库唯一入口，审计 A-07）、C4（handler 下沉与任务状态只读，A-06）、C6（去掉静默降级，A-08）。父任务与子任务映射见 `.trellis/tasks/09-29-arch-convergence/prd.md`。
