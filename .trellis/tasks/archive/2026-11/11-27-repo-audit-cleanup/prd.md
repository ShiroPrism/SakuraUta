# 全仓架构、依赖、文档与代码质量审计治理（Parent PRD）

> 任务目录：`.trellis/tasks/11-27-repo-audit-cleanup`  
> 状态：`planning`（仅规划产物，待用户 Step 1.4 审阅确认后再启动子任务 1）

## 1. 背景与目标

围绕 `/grill-with-docs` 四路全仓只读审计的实测证据与用户确认的 12 项决策（`Q1~Q12`），分 4 个独立可验证的交付批次完成 SakuraUta 全仓收敛治理：

1. 清理冗余/错位依赖，大幅压缩桌面端 `app.asar` 打包体积（预计立减 ~51.3 MB），退场失效浏览器开发模式与损坏脚本。
2. 彻底清除 A 类确认死代码、闲置 shadcn UI 组件，并按「零历史兼容」基线清掉旧库/旧配置/旧 `localStorage` 迁移守卫，同时消除四处跨层「第二真相」。
3. 将遗漏的 101 个桌面端测试接入 `pnpm test`，堵住 `handler-no-db` 门禁盲区并升级 CI 质量网。
4. 对齐 `PRODUCT.md` / `README.md` / `AGENTS.md` / `CONTEXT.md` / `docs/glossary.md` / `.trellis/spec/` / `docs/adr/` / `change-log/` 的唯一真实口径。

## 2. 已定案决策清单（Q1–Q12）

| 编号 | 决策结论 | 归属子任务 |
| --- | --- | --- |
| **Q1 (A)** | 删除 `apps/desktop/package.json` 冗余 `wanakana`（同步改 `apps/desktop/AGENTS.md`）；**保留** `packages/nlp` 的 `wanakana`（508 KB、0 传递依赖，Lindera 无法替代 `toRomaji` / `toKana` IME / 长音规则） | Child 1, Child 4 |
| **Q2 (A)** | **零历史兼容基线**（对齐 ADR-0050「尚未发布无存量外部用户」）：把 `meta_*` 列合入 `indexer` `CREATE TABLE song_state` DDL；移除 `packages/core/src/schema-migration.ts`、`ensureSongMetadataColumns`、`ensureRemoteTrackColumns`、5 处散落 `PRAGMA table_info`/`hasColumn`、退场的 `remote_tracks.local_song_id` 守卫与 `markRemoteDownloaded`、`legacyNavToPath`、单目录设置兼容、`LEGACY_ANKI_NOTE_TYPE`、flat TTS 迁移、`OKASHI_LIBRARY_DIR` 与前端旧 main 防御分支 | Child 2 |
| **Q3 (A)** | 彻底退场失效的 `dev:desktop:browser*`、`apps/desktop` 的 `dev:browser`/`dev:vite`、`apps/desktop/vite.config.ts`、根 `concurrently` 与浏览器联调文档（修订 ADR-0039） | Child 1, Child 4 |
| **Q4 (A) + Q9 (A)** | 将 9 个纯 renderer UI 包从 `apps/desktop` `dependencies` 移入 `devDependencies`（省 ~39.59 MB）；用 `apps/desktop/src/main/services/ffmpegSlicer.ts`（`execFile('ffmpeg', ...)`）替换 `fluent-ffmpeg` + `@types/fluent-ffmpeg`（省 ~11.74 MB），并在 `tests/check-architecture.mjs` 的 `no-child-process` 登记单文件 `allowlist` + 修订 ADR-0038 决策 1 | Child 1, Child 4 |
| **Q5 (A)** | 保留 `packages/music-import` 多平台匿名客户端与 `route-to-netease`；修复 `scripts/check-anon-playlist-import.mjs` 的 ESM `createRequire` 报错并改名为 `probe:anon-playlist-import`（`scripts/probe-anon-playlist-import.mjs`） | Child 1 |
| **Q6 (A)** | 全量文档治理：更新 `PRODUCT.md`/`README.md` 为 `ja + en` 完整学习面；严守 `CONTEXT.md`（纯领域）与 `docs/glossary.md`（架构实现，去重 15+ 重复词条并修陈旧项）；清除 `.trellis/spec/guides/` 上游 Trellis 泄漏段；修复 `.trellis/spec/frontend/` 失效路径与矛盾；补齐 10+ 份 ADR 修订注记、3 份旧审计结案横幅与 `0.83.0` 后遗漏的 `change-log/` | Child 4 |
| **Q7 (B)** | 将全部 101 个桌面端测试接入 `pnpm test`；收紧 `handler-no-db` 门禁覆盖 `indexDb`/`openIndex`/`.prepare(`；补齐 `tsconfig.base.json` 映射与 `.github/workflows/ci.yml` 门禁；`vue-tsc` 拆为后续独立专项，不纳入本父任务 | Child 3 |
| **Q8 (A) + Q10 (A) + Q11 (A)** | 清 A 类 11 项死代码与 4 组闲置 shadcn UI 组件；保留并修复 `probe-36`（补 `/playlists`）与 `manual-anki-e2e.mjs`（默认输出改 `os.tmpdir()`）；收敛 4 处第二真相（`parseSongIdFallback`、`httpBody.ts`、`findWorkspaceRoot`、`WordStatsPosFilter`/`WordStatsSort`）；修复 `packages/search` 4 处只读打开遗漏 | Child 2 |
| **Q12 (A)** | 1 个父任务 + 4 个子任务按 `1 → 2 → 3 → 4` 顺序推进；不新增冗余 ADR，仅修订既有 ADR | Parent |

## 3. 明确不做（Non-Goals）

- **不做超大文件结构拆分**：`packages/indexer/src/index.ts`、`lyrics-grammar.ts`、`LyricsMetadataPanel.vue`、`App.vue`、`youtubePlaybackService.ts` 等 Top 15 超大文件仅记入审计台账，不在本轮拆分。
- **不引入 `vue-tsc`**：按 Q7 (B) 延后为独立任务，避免存量 `.vue` 类型债阻塞本轮清理。
- **不裁剪 `packages/music-import` 多平台代码**，不移除 `packages/nlp` 的 `wanakana`。
- **不新建 ADR**：所有规则收敛均落在既有 ADR（0030 / 0038 / 0039 / 0050 等）的修订注记中。

## 4. 子任务映射与执行顺序

> 父子关系不自动阻塞执行；下方明确规定串行顺序 `1 → 2 → 3 → 4`。

| 顺序 | 子任务目录 | 负责交付物 | 依赖与交接理由 |
| --- | --- | --- | --- |
| **1** | `11-27-audit-1-deps-packaging-scripts` | 依赖声明清理、9 UI 包移 `devDependencies`、`ffmpegSlicer` 替换 `fluent-ffmpeg`、退场 `dev:desktop:browser*`/`vite.config.ts`、修复坏脚本与删 `.tmp-esm-test/` | 优先调整依赖树与 `no-child-process` 白名单（`ffmpegSlicer.ts`），确保后续门禁基线干净 |
| **2** | `11-27-audit-2-dead-code-compat-closure` | A 类 11 项死代码 + 14 闲置 UI 文件清理、B 类零历史兼容收口、`meta_*` 并入 `indexer` DDL、4 处第二真相收敛、`search` readonly 修复、探针修复 | 依赖 Child 1；必须先移除 `GET /api/song-stats` 里的 handler 越界 SQL，Child 3 的 `handler-no-db` 收紧才能通过 |
| **3** | `11-27-audit-3-tests-gates-ci` | 101 桌面测试接入 `pnpm test`、收紧 `handler-no-db`、补 `tsconfig.base.json`、`ci.yml` 补全门禁与离线 checks | 依赖 Child 1 & 2 已清理 `ffmpegSlicer`、`/api/song-stats` 与 `getAppInfo` 门禁边界 |
| **4** | `11-27-audit-4-docs-glossary-adrs` | `PRODUCT/README/AGENTS`、`CONTEXT` vs `glossary` 分治、`.trellis/spec/` 去泄漏与纠偏、ADR 修订注记、旧审计横幅、`change-log/` 与版本收敛 | 最后执行，确保所有文档、计数（如 preload 13 成员、usecases 1 处）和版本号与最终代码 100% 一致 |

## 5. 跨子任务终验标准（Integration Gate）

全部 4 个子任务完成后，在父任务收尾复核以下门禁全部通过：
1. `pnpm install --frozen-lockfile`（或更新后的 lockfile 校验通过）与 `pnpm build` 通过。
2. `pnpm check`（含 `lint`、`format:check`、`typecheck`、`check:architecture`、`check:app-icons`、`check:agents-budget`）通过，且 `check:architecture` `violations=0`、`exemptions=0`。
3. `pnpm test`（覆盖全仓包单测与 101 个桌面端测试）全部通过，零失败。
4. `pnpm check:search-recall`、`pnpm check:lyrics-grammar`、`pnpm check:theme-tokens`、`pnpm check:prototype-pages`、`pnpm check:subtitle-pairing`、`pnpm check:subtitle-role-audit`、`pnpm check:playback-interlude`、`pnpm check:library-roots`、`pnpm check:app-shell`、`pnpm check:window-state` 全部通过。
5. `pnpm --filter @okashi/desktop build` 与 `pnpm package:desktop`（或 `check:packaged-desktop`）通过，验证 `app.asar/node_modules` 体积较 `0.82.0` 的 95.58 MB 明显下降（预期减少 ~51 MB）。
