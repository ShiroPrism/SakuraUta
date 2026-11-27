# 死代码清理、零历史兼容收口与第二真相收敛（Child 2 PRD）

> 所属父任务：`.trellis/tasks/11-27-repo-audit-cleanup`  
> 执行顺序：**第 2 批（依赖 Child 1 完成；先于 Child 3 的门禁收紧）**  
> 状态：`planning`

## 1. 需求目标

1. **清除 A 类全部确认死代码（11 项）与闲置 UI 组件（14 文件）**：消除僵尸 IPC/HTTP 路由、重复关闭包装、零调用导出与闲置 shadcn-vue 组件目录。
2. **按「零历史兼容」基线收口 B 类历史迁移代码（6 组）**：把后加的 `meta_*` 列并入 `indexer` 主 DDL，移除旧表/旧列改名迁移、散落的 `PRAGMA table_info`/`hasColumn` 兜底、退场的 `remote_tracks.local_song_id` 守卫、旧 `localStorage`/配置/`OKASHI_LIBRARY_DIR` 迁移及前端兼容旧 main 进程的防御分支。
3. **收敛 4 处跨层「第二真相」**：`parseSongIdFallback`、`httpBody.ts`、`findWorkspaceRoot`、`WordStatsPosFilter`/`WordStatsSort`。
4. **修复剩余代码质量隐患**：修复 `packages/search` 4 处独立查询打开 SQLite 时漏传 `{ readonly: true }`；修复 `probe-36-min-window-size.mjs`（补 `/playlists`）与 `manual-anki-e2e.mjs`（去除已归档任务默认路径）。

## 2. 边界与约束

- **浏览器安全约束**：`parseSongIdFallback` 与 `WordStatsPosFilter`/`WordStatsSort` 放入 `@okashi/core` 根入口（零 Node API）；`findWorkspaceRoot` 依赖 `node:fs`/`node:path`，只可放入 `@okashi/core/workspace-settings`，不得从 `@okashi/core` 根入口 re-export。
- **不删除保留的探针与多平台能力**：保留 `probe-34/35/36`、`manual-anki-e2e.mjs` 与 `packages/music-import` 多平台匿名客户端。
- **本批不改文档/ADR/spec 文本**（留给 Child 4），只改代码、门禁白名单（随 `getAppInfo` 移除同步收窄）及随动单测。

## 3. 验收标准

1. A 类 11 项死代码、4 组零引用 shadcn UI 目录（`badge`/`card`/`scroll-area`/`separator`）及 4 个零引用子组件已全部移除；`ipc-native-surface-only` 白名单同步移除 `getAppInfo`。
2. `packages/core/src/schema-migration.ts`、`apps/desktop/src/main/handlers/readJsonBody.ts`、`packages/nlp/src/en-tokenizer.ts` 已删除；`indexer` `CREATE TABLE song_state` 包含完整 `meta_*` 列；全仓不再有 `PRAGMA table_info` 兼容分支、`local_song_id` 退役守卫、`legacyNavToPath`、`LEGACY_ANKI_NOTE_TYPE` 与 `OKASHI_LIBRARY_DIR`。
3. 4 处第二真相各自收口为单一实现，且 `packages/cli` 正确响应 `OKASHI_APP_ROOT`。
4. `packages/search/src/index.ts` 全部独立读路径均以 `{ readonly: true }` 打开库。
5. `pnpm build && pnpm typecheck && pnpm test && pnpm check:renderer && pnpm check:corpus-revision && pnpm check:architecture && pnpm check:search-recall && pnpm check:theme-tokens && pnpm check:prototype-pages && pnpm --filter @okashi/desktop build` 全部通过。
