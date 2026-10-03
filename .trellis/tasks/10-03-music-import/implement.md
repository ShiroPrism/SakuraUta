# 执行计划 — 外部歌单导入（10-03-music-import）

> 通用纪律：任何批次完成后都跑 `pnpm check:architecture`；改 `packages/*` 后要在桌面端做运行时验证时**先 `pnpm build`**；校验类用例一律用临时夹具目录。

## 批次 0 — 调研与设计（本会话已完成）

产出：本任务三件套（prd/design/implement）+ `docs/adr/0041-external-playlist-import.md` + `CONTEXT.md` 术语 + `docs/glossary.md` 术语。未动任何源码。

## 批次 A — 包骨架 + 纯逻辑 + 离线单测（首批实现）

**新建文件**：

```
packages/music-import/
  package.json            # 对齐 packages/lyric-parser：type module / main dist/index.js / exports
                          # scripts: build=tsc -p tsconfig.build.json, typecheck=tsc -p tsconfig.json --noEmit,
                          #          test=tsx --test tests/**/*.test.ts
                          # dependencies: @meting/core（^1.6.1）；如需要再加 @okashi/core（workspace:*）
  tsconfig.json           # extends ../../tsconfig.base.json, outDir dist, include src/**/*
  tsconfig.build.json     # extends ./tsconfig.json（对齐 sibling，实测其内容后照抄）
  src/meting.d.ts         # @meting/core 最小类型声明（format/site/playlist/url/lyric/search/error）
  src/types.ts            # design.md §2 全部类型与常量
  src/match.ts            # design.md §4（移植，含负例注释）
  src/playlist-url.ts     # 网易云 URL/ID → playlistId
  src/naming.ts           # 清洗 + 截断 + 序号
  src/lyrics.ts           # tlyric 同时间戳合并 → .lrc 文本
  src/providers/meting.ts # 唯一 @meting/core 引用点；JSON.parse + guard；串行 + 250ms 间隔
  src/providers/lrclib.ts # search + 过滤 + 429/Retry-After + 10s 超时；base URL 常量
  src/planner.ts          # 目标相对路径 + 已存在跳过 + 批内冲突序号
  src/downloader.ts       # fetch → .part → rename；并发 2；AbortController；清理 .part
  src/import-runner.ts    # 编排 + 进度回调 + 取消；逐曲结果
  src/index.ts            # 导出面（types + runner + planner + playlist-url）
  tests/*.test.ts         # design.md §8 列出的 7 个测试文件
```

**验证命令**（全绿才算完成）：
1. `pnpm install`（新增依赖）
2. `pnpm --filter @okashi/music-import typecheck`
3. `pnpm --filter @okashi/music-import test`
4. 根 `pnpm typecheck && pnpm test`

**回滚点**：整批为新增文件，删目录即回滚；`pnpm-lock.yaml` 同步回退。

## 批次 B — 桌面接线 + 门禁 + probe + CLI

**改动文件**：
- `apps/desktop/src/main/services/importService.ts`（新增，单飞 + 进度 + 预览缓存 + `scheduleAutoIndex('import')`）
- `apps/desktop/src/main/handlers/importHandlers.ts`（新增，纯 transport）
- `apps/desktop/src/main/server/apiServer.ts`（挂 4 条路由，独立小段）
- `tests/check-architecture.mjs`（+2 门禁 + 夹具自检）
- `scripts/probe-import.mjs` + 根 `package.json`（`probe:import` 入口）
- `packages/cli/src/**`（`import --plan <url>` 子命令）

**验证**：
- `pnpm check:architecture`（新门禁 + 既有 5 条）
- `pnpm --filter @okashi/desktop build`
- 实机（dev 实例）：真实小歌单（3–5 首）走 `preview → start → status → cancel` 各一次；导入后「歌曲」「文件夹」可见可播、歌词/注音/分词/词典可用；取消后无 `.part` 残留
- `pnpm probe:import -- --url <真实歌单>`
- `pnpm dev:cli -- import --plan <真实歌单>`

**回滚点**：接线为独立文件 + `apiServer` 单段挂载 + 新增门禁段，可单段 revert。

## 批次 C — renderer 导入视图

**改动文件**：`views/ImportView.vue`、`composables/useImport.ts`、`router.ts`、`types/ui.ts`、`useViewBindings.ts`。

**验证**：
- `pnpm check:app-shell`；dev 实例在跑时 `pnpm check:app-shell -- --cdp`（八页导航 + 控制台零 error）
- 实机完整流程：链接 → 预览（曲目数/不可取源标记）→ 开始 → 进度 → 失败清单；取消；重复导入跳过
- `pnpm check:prototype-pages`（不得复活 mock 语义）

**回滚点**：视图 + 三处注册可单批 revert。

## 收尾（Phase 3）

- `change-log/0.40.0.md`（行为变化 + 验证证据 + 回滚）
- AGENTS 更新：`apps/desktop/AGENTS.md` 验证重点加「导入链路」回归条目；根 `AGENTS.md` 常用命令补 `pnpm probe:import`
- 全量：`pnpm typecheck && pnpm test && pnpm check:architecture`
- 提醒用户提交（仓库规范：重命名单独 commit；本次无重命名）

## 审查门禁（每批完成时自查）

1. 是否引入第二个 provider 实现 / 第二份 URL 解析 / 第二份命名规则？（`@meting/core` 只许出现在 `providers/meting.ts`）
2. 是否出现"吞错成空结果"的路径？（ADR-0011 纪律）
3. `packages/music-import` 是否保持 Node 可独立导入、无 Electron？
4. handler 是否只做 transport？service 是否越权 new Database / spawn？
5. 临时夹具目录纪律：测试与校验不得拿真实曲库根当输入。