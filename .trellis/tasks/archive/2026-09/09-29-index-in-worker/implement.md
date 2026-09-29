# C1 执行计划

对应需求见 [prd.md](./prd.md)；技术设计见 [design.md](./design.md)。

## 步骤

| 步 | 动作 | 落点 | 验证 |
|---|---|---|---|
| 1.1 | 新增 worker 入口：按 `mode` 分发到 `rebuild()/index()/enrichTokens()/backfillDurations()`；`onRebuildProgress`/`onProgress` → `postMessage({type:'progress'})`；`done`/`error` 消息 | `apps/desktop/src/main/workers/indexWorker.ts` | `pnpm --filter @okashi/desktop build` 产出 `out/main/indexWorker.js` |
| 1.2 | main rollup `input` 增加 worker 入口 | `apps/desktop/electron.vite.config.ts` | 同上 |
| 1.3 | 新增 runner：族内串行、`start/cancel/done`、唯一写 `rebuildProgress`；`rebuild`/`index` 启动前 cancel 在跑的 enrich/backfill | `apps/desktop/src/main/services/indexTaskRunner.ts` | 单测或手工：连续 start 两次 rebuild，第二次前第一次已 cancel |
| 1.4 | `libraryIndexer` 改造：删 4 个 spawn 函数 + 2 个 stdout 解析器 + `cmd.exe`/超时 kill；`triggerAutoIndexNow` / `launchLibraryRebuildTask` / `triggerBackfillDurations` / `triggerEnrichTokens` 改调 runner，保留原有善后顺序 | `apps/desktop/src/main/services/libraryIndexer.ts` | `grep -n "pnpm\|child_process" libraryIndexer.ts` = 0 |
| 1.5 | shutdown 增加 `runner.cancel()` | `apps/desktop/src/main/server/apiServer.ts` | 重建中退出应用：无残留 worker（任务管理器/`ps` 观察） |
| 1.6 | desktop 依赖 + `dev`/`build` 前置构建 indexer | `apps/desktop/package.json` | 冷启动 `pnpm dev:desktop` 后索引可用 |
| 1.7 | 注释修正：删除「desktop 不能依赖 indexer」的失效理由 | `packages/core/src/schema-migration.ts:13-15`、`main/services/songLibraryService.ts:353-356` | 文意与实际一致（索引写在 worker 内） |
| 1.8 | 数据基线采集（改造前）：副本库 + 关键计数 | 临时目录（不提交） | 记录 `song_state` / `song_lyrics` / `lyric_tokens` 行数、`duration_sec` 非零数、`pos='unknown'` 占比 |

## 验收（改造后逐项执行）

| # | 断言 | 方法 |
|---|---|---|
| V1 | 无进程外调用 | `grep -rn "pnpm\|child_process" apps/desktop/src/main` = 0 |
| V2 | 增量索引等价 | 副本库上改一个 `.lrc` → 自动索引跑完 → summary 与步 1.8 基线对比；revision 前进一次；renderer 列表刷新 |
| V3 | 重建等价 | 设置页「保存并重建」（副本库）→ 字段逐项比对；成功后 effective 回填；行数差异仅限 rebuild 语义内既有差异 |
| V4 | 取消可用 | 重建中点取消 → `rebuildInProgress=false`、消息为失败/取消态、随后可立即再重建并成功 |
| V5 | 并发窗口关闭 | 触发增量索引（enrich 在跑）后立即重建 → enrich 被 cancel；重建结束 `pos='unknown'` 占比与干净重建一致 |
| V6 | 打包态可用 | `pnpm package:desktop`（或 `pnpm deploy` 产物）内：`node_modules/@okashi/indexer/dist` 存在；在产物中完成一次增量索引 + 一次重建 |
| V7 | 搜索不回归 | `pnpm dev:cli -- search 可愛い`（及 4 词 + 跨语言 3 例）结果与改造前一致 |
| V8 | CLI 未破坏 | 副本库上 `pnpm dev:cli -- rebuild` / `index` / `search` 均可跑 |
| V9 | 无孤儿 | 应用退出后无残留 node/electron 子进程；重建中退出也不留 |

## 门禁

```
pnpm build                                    # indexer dist 必须先有（worker external 解析）
pnpm typecheck
pnpm test
pnpm --filter @okashi/desktop build
pnpm check:architecture                       # C0 建立；本批应收网「pnpm/spawn」两项
```

## 回滚

- 单批 `git revert` → 回到 CLI 链路（CLI 与 `SqliteIndexer` 未改，回滚后立即可用）。
- 回滚后**必须重启 dev 应用**（main/preload 重建）。
- 数据无回滚需求：worker 与 CLI 写同一套 schema，无格式变化。

## 明确不做

见 [prd.md](./prd.md) 「明确不做」。特别提醒：**不要顺手**把 `initializeServices()` 提前、把 enrich 改成同步、或把 `commitEverySongs` 改成 100（桌面现值 50 是既有语义）。