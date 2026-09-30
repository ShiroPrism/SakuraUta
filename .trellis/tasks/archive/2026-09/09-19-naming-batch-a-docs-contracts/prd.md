# 批次 A：命名规范落地与零 schema 收敛

> Trellis 任务：`.trellis/tasks/09-19-naming-batch-a-docs-contracts`
> 父任务：`.trellis/tasks/09-19-index-schema-naming`
> 前置：无（可立即开工）
> 定位：**零 schema 变更**。本批次不碰任何数据库结构，因此不可能影响视频可观察行为。
> 它的真正价值是两件事：① 把「索引库命名」这件一直没有权威依据的事立成规范并纠正三处事实错误；
> ② 为批次 B 备好安全网（枚举断言 + 前缀往返契约测试）。

## Goal

1. 让**下一个 agent 不再复述「SQLite 改名要重建」**这个错误前提 —— 它直接导致 ADR-0027 §3 把一次可做的收敛判为「成本高于收益」。
2. 把 `subtitle_source` 那种「一张新表引入三种风格漂移」的可能性从根上掐掉：立规范、加断言。
3. 消 `kind` 一词两义，避免改 `MediaKind` 相关逻辑时误伤扫描任务分支。
4. 为批次 B 提供两条自动断言（`media_kind` 取值域、`video:` 前缀往返），使 B 失败时能区分「命名问题」与「数据问题」。

## Requirements

### R1 规范落地

- R1.1 `docs/adr/0030-index-schema-naming-conventions.md` 已产出（父任务阶段 0），本批次负责**把它接进既有文档体系**。
- R1.2 `ADR-0027` 增「分叉说明」：§3（接受列名重载）与「后续重构方向」条目已被 ADR-0030 取代，**保留原文供追溯**，不得删改原决策文本。
- R1.3 `.trellis/spec/guides/repository-architecture-and-operations.md` 增一行指针 → ADR-0030（规范正文不复制进 spec）。

### R2 事实纠偏

- R2.1 `AGENTS.md` 增一条：SQLite 3.53.4（better-sqlite3 13.0.2）支持 `ALTER TABLE … RENAME COLUMN`（3.25+）/ `RENAME TO`（3.1+）/ `DROP COLUMN`（3.35+）；改名**保留数据、自动改写依赖索引与视图**，**不需要重建索引库**；schema 标识符改名走 `PRAGMA table_info` 探测 + 幂等 RENAME。
- R2.2 `docs/glossary.md:122`「媒体 kind 维度缺失…Phase 3 的前置工作」标失效（已由 0.29.0 兑现），**不改编排定位**（它是 ADR-0011 的审计债登记册）。
- R2.3 `CONTEXT.md` **只核对措辞**：确认媒体与字幕节的领域词与代码无冲突用词。**不得**在其中写入代码标识（`CONTEXT.md` 是纯词汇表）。映射由 ADR-0030 §2 承担。

### R3 消歧

- R3.1 `packages/indexer/src/scanner.ts` 的 `StatJob.kind` → `jobKind`（含定义 `:595-598` 与使用点 `:636` / `:642`）。取值域不变：`'lrc' | 'subtitle' | 'audio' | 'video'`。
- R3.2 明确**不合并** `StatJob` 的类型与 `MediaKind`：前者是扫描阶段的文件分类（含「歌词 vs 字幕」这一对），后者是入库后的媒体身份。合并会把扫描期概念泄漏进领域模型。

### R4 枚举约束（批次 B 的安全网）

- R4.1 `@okashi/core` 导出显式枚举集合（如 `MEDIA_KINDS`，`as const`），作为 `MediaKind` 取值的唯一真源。
- R4.2 `@okashi/core` 导出运行时断言（如 `isMediaKind` / `assertMediaKind`），供索引器与桌面端读 DB 后使用。
- R4.3 索引器读 `media_kind` 处（`packages/indexer/src/index.ts:825` / `:847`）过断言：非法值按 `'audio'` 兜底并**告警一次**（不静默、不抛错 —— 与既有「静默降级」文化相反）。
- R4.4 **不加 DB CHECK 约束**（理由见 ADR-0030 §4）。

### R5 命名契约测试（非 schema 部分）

- R5.1 `video:` 前缀往返：`isVideoSongId(VIDEO_SONG_ID_PREFIX + x)` 为真；`stripMediaPrefix(VIDEO_SONG_ID_PREFIX + x) === x`；`mediaKindOfSongId(VIDEO_SONG_ID_PREFIX + x) === 'video'`；不含前缀的 songId 三个函数行为不变。
- R5.2 `MEDIA_KINDS` 与 `MediaKind` 类型一致（集合元素与类型取值域双向覆盖）。
- R5.3 测试落在 `packages/core/tests/`（既有 `lyric-text.test.ts` / `pos-taxonomy.test.ts` 同目录同模式）。**列名清单断言不在这里** —— 它属于批次 B。

### R6 预留注释

- R6.1 `packages/indexer/src/index.ts:1236-1240` 的 `song_state` 列旁注释增一句「目标名见 ADR-0030 §2，改名在批次 B」，让批次 B 之间的中间态可解释。
- R6.2 `packages/core/src/index.ts` 的 `VIDEO_SONG_ID_PREFIX` 注释增一句：**没有 `AUDIO_*` 对称常量、`stripMediaPrefix` 用泛称，是有意为之**（前缀是 video 专有的；泛称对任意 songId 都安全）。

## Acceptance Criteria

- [ ] AC1 ADR-0027 的分叉说明已加，原文未删改；ADR-0030 被 `ADR-0027` 与 spec guides 双向引用。
- [ ] AC2 `AGENTS.md` 的 SQLite 事实提示已加，措辞为事实陈述（含版本号与「不需要重建」结论）。
- [ ] AC3 `docs/glossary.md` 的失效条目已标记；该文件其余部分未动。
- [ ] AC4 `grep -rn "\.kind" packages/indexer/src/scanner.ts` 不再命中 `StatJob`；`StatJob` 全部改为引用 `jobKind`。
- [ ] AC5 `MEDIA_KINDS` 与断言函数可从 `@okashi/core` 导入；索引器两处读取点已过断言。
- [ ] AC6 `packages/core/tests/` 下新增前缀往返与枚举一致性测试，全绿。
- [ ] AC7 门禁全绿：`pnpm build` / `pnpm typecheck` / `pnpm --filter @okashi/desktop build` / 全量 `node --test`。
- [ ] AC8 实机对 `D:\temp` 走查视频路径**无行为变化**（本批次不碰 DB，此条是回归确认而非期望变化）。
- [ ] AC9 全仓 `git diff` 中**不出现任何 `ALTER TABLE` / `CREATE TABLE` 的新增或修改**（零 schema 的机械证明）。

## Notes

- 本批次**不产生**任何 DB 变更，因此回滚 = `git revert`，无残留。
- 「双名兜底」不在这里 —— 它属于批次 B（有期限的过渡态）。
