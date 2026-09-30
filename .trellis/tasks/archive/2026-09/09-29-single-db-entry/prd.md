# C2 单一数据库入口：desktop 侧收敛 new Database

## Goal

把 `apps/desktop/src/main` 内对 `data/okashi.sqlite` 的 8 个 `new Database` 入口收敛为一个模块（`services/indexDb.ts`），统一连接策略（readonly / rw 两态、pragma 一次、schema 收敛一次），消除「读路径以 rw 打开」「handler 直接开库」「schema 谁开谁改」三类隐患。

## Background

- 审计证据（A-07）：`docs/architecture-audit-2026-09-29.md` 第三节。入口清单：`fileResolver.ts:158`（readonly 池）、`videoResolver.ts:22`（readonly 池）、`songLibraryService.ts:79/204/246/415/490`（含两处 rw 与一处「为跑迁移而 rw 打开」）、`apiServer.ts:351`（handler 内 rw 写入）、`mediaHandlers.ts:472`（handler 内 readonly）；WAL 设置不一致；`ensureSongStateSchema` / `ensureSongMetadataColumns` / `migrateIndexSchemaIdentifiers` 三处 schema 触点在读路径上。
- 决策：ADR-0038 决策 2；父级设计 §2 C2。

## Requirements

- R1 新增 `main/services/indexDb.ts`：`openIndexRead(dbPath)` / `openIndexWrite(dbPath)`；按 dbPath 缓存（读池与写连接分开）；统一 pragma（WAL / synchronous / mmap / cache，沿用 indexer 的既有取值）；首次打开该 dbPath 时执行一次 schema 收敛（既有 `ensureSchema` 形态 + `migrateIndexSchemaIdentifiers`）。
- R2 收敛全部调用点：`fileResolver` / `videoResolver` / `songLibraryService`（5 处）/ `mediaHandlers` / `apiServer` 改为经入口取连接。
- R3 读路径只读：`handleAllSongs` 不再以 rw 打开（schema 确保移到入口）；后台 metadata 补全保留写连接但经 `openIndexWrite`。
- R4 关闭语义不变：`closeReadOnlyDbs()` / `closeVideoReadOnlyDbs()` 名称与调用点保留，内部转发到入口；shutdown 行为不发生可观察变化。
- R5 保留 ADR-0030 §3 的双名兜底（`resolveIndexColumn`）——它是**有期限的过渡态**，本批只把它的执行位置收敛，不删除。
- R6 门禁：`new Database` 在 `apps/desktop/src/main` 内仅命中 `indexDb.ts`（C0 门禁的 db 项收网）。

## Acceptance Criteria

- [ ] `grep -rn "new Database" apps/desktop/src/main` 仅命中 `services/indexDb.ts`（其余为 packages 与测试）。
- [ ] 曲库列表 `/api/songs`、歌词行 `/api/song-lines`、封面 `/api/cover-file`、时长 `/api/song-stats` 四条读路径实机回归（列表秒回、歌词行注音/罗马音正常、封面显示、时长正确）。
- [ ] 旧库首开（造一个缺列/旧列名的副本库）→ schema 收敛成功且 `resolveIndexColumn` 兜底仍可读；再打开一次幂等。
- [ ] `handleAllSongs` 打开的是 readonly 连接（`PRAGMA query_only` 或连接标记断言）。
- [ ] 关闭应用后无残留 `-wal` 增长、无连接未关（进程可正常退出）。
- [ ] `pnpm typecheck` / `pnpm --filter @okashi/desktop build` 通过。

## 依赖与顺序

- 依赖 C0（门禁与规则）；与 C1 无冲突，可并行或先后。
- 若 C4 先行，`PUT /api/song-duration` 的写入会先下沉到 `songLibraryService`，本批只需收敛连接（两批互相兼容）。

## 明确不做

- 不改 `packages/indexer` / `packages/search` 的连接策略（worker/子进程内天然单写者）。
- 不删双名兜底（ADR-0030 §3 的过渡态，另行收网）。
- 不改 schema 标识符、不新增列、不做 `user_version` 迁移 runner（glossary 已登记为独立诉求）。
- 不引入 ORM / query builder / repository 抽象。

## Notes

- `design.md` 与 `implement.md` 在 start 前补齐（需先确定 `indexDb` 的 API 形状与既有 `hasColumn` 探针的迁移方式）。
- 本批**零数据风险**（只改连接与迁移位置），回滚为单批 `git revert`。