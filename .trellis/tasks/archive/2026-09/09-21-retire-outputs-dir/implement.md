# implement.md — 退役 outputs 目录

> 顺序执行。改动面 = 文件移动 + 1 行注释 + 文档同步 + 1 条 gitignore，**零产品行为变更**。
> 全程使用本机已配置的 `lint-staged --no-stash` 钩子；**不得**用 `--no-verify` 绕过。

## 前置

- [ ] **P0** 确认 `.husky/pre-commit` 含 `--no-stash`（否则提交会删工作区文件，见 `change-log/0.32.3.md` 附节）。
- [ ] **P1** 确认 `git status` 干净。
- [ ] **P2** 确认 `packages/indexer/dist/scanner.js` 存在（参数化检查脚本要 import 它）；缺则先
      `pnpm --filter @okashi/indexer build`。

## 实施

- [ ] **S1 工具归位（`scripts/`）**
  `git mv outputs/run-eslint.mjs scripts/run-eslint.mjs`、`git mv outputs/cdp-shot.mjs scripts/cdp-shot.mjs`。
  验收：两文件在 `scripts/` 下，`node scripts/run-eslint.mjs <某个 .ts 文件>` exit 0。

- [ ] **S2 历史验收脚本归位（`scripts/`）**
  `git mv` 迁 `verify-batch-a.mjs`、`verify-batch-b.mjs`、`verify-corpus-revision.mts`、`verify-lyric-text.mts`。
  ⚠️ **内容不动**（它们是一次性实证，只需可查可重跑）。

- [ ] **S3 档案与审计归位（`docs/`）**
  `git mv outputs/git-incident-2026-09-14.md docs/incident-2026-09-14-git-history-loss.md`；
  `git mv` 迁两份 `video-naming-*.md` 到 `docs/`。

- [ ] **S4 参数化检查脚本（`tests/`）**
  新建 `tests/video-subtitle-pairing-check.mjs`（`outputs/probe-15-alist-network-drive-scan.mjs` 的重写版）：
  - 合成夹具模式（默认）：`mkdtemp` 造 `.mkv` + `.scjp.ass` + `.tcjp.ass` → 跑 `scanLibrary` → 断言
    `songs.length === 1`、`subtitleFiles.length === 2`、首选 `.scjp.ass`、`langSuffix` ∈ {`scjp`,`tcjp`}、
    `unavailableDirs` 为空；跑完清理临时目录。
  - `--root <dir>` 模式：对真实视频根跑同一套断言（条目 ≥ 1、每集恰 1 份首选、无不可用根）。
  - `--help` / 未知参数 / dist 缺失 → `exit 2` 并打印明确提示。
  - **不写任何绝对路径**；**不**保留旧口径对拍逻辑（方法与结论已在 `change-log/0.32.3.md`）。
  验收：三种调用方式见 V2/V3。

- [ ] **S5 根检查入口**
  根 `package.json` 的 `scripts` 增加
  `"check:subtitle-pairing": "node tests/video-subtitle-pairing-check.mjs"`。
  ⚠️ 不要把它并入 `test`（`pnpm test` 只跑 `packages/*`）。

- [ ] **S6 删除垃圾 + 收尾 `outputs/`**
  `git rm outputs/desktop-player-ui-update-summary.md outputs/electron-view.png`；
  直接删两个未跟踪日志 `outputs/probe-15-run.log`、`outputs/probe-15-oldbehavior.log`；
  确认 `outputs/` 已空 → `.gitignore` 追加 `outputs/` → `git rm -r outputs`（清掉索引残留）。

- [ ] **S7 文档同步**（严格按 design §6 的矩阵逐项改）
  - `useWindowControls.ts:16` 注释去路径
  - `AGENTS.md` / `apps/desktop/AGENTS.md`：旧 `outputs/xxx` 引用改为新路径或「已迁移/已丢失」
  - `.trellis/spec/guides/index.md:78` → `tests/video-subtitle-pairing-check.mjs`
  - `docs/adr/0018`（2 处）、`docs/adr/0030`（1 处）→ 新路径
  - `change-log/0.32.3.md` → 探针路径改新路径；日志引用改述
  - `resource/git-sync-2026-09-18.md` → 事故档案新路径
  - 活记忆 3 个（`MEMORY.md` / `MEMORY-verification.md` / `MEMORY-schema.md`）→ 路径 + 纪律

- [ ] **S8 新增纪律（防再发，写进 `AGENTS.md`）**
  在「文档维护」附近加一条，明确：
  > **禁止新建 `outputs/` 式的平行产物目录**。新产物一律按职责归位：
  > ① 会被手工运行的**回归检查** → 根 `tests/`，且**必须环境无关**（默认参数下用自造夹具即可通过，
  > 真实路径只作为可选参数）；② **工具** → `scripts/`；③ **报告 / 审计 / 事故档案** →
  > Trellis 任务目录（`prd.md`/`design.md`/`implement.md`/`research/`）或 `docs/`；
  > ④ **运行时日志与截图** → 不提交。

- [ ] **S9 变更日志**
  新建 `change-log/0.32.4.md`（**只提修订号**；不改 `package.json` 版本）：
  分拣表、迁移映射（含 `git mv` 前后路径）、「为什么不做历史重写」（引 design §2）、
  新的产物放置纪律、以及「本版无行为变更」。

## 验证

- [ ] **V1** `node tests/video-subtitle-pairing-check.mjs --help` → 打印用法，exit 0
- [ ] **V2** `node tests/video-subtitle-pairing-check.mjs`（**无参数**，环境无关性证明）→ exit 0
- [ ] **V3** `node tests/video-subtitle-pairing-check.mjs --root "Y:\夸克网盘\アニメ\[DBD-Raws][【我推的孩子】]…"`
      → exit 0（该盘离线时允许失败，但**必须打印明确的"根不可读"而非静默通过**）
- [ ] **V4** `node tests/video-subtitle-pairing-check.mjs --bogus` → exit 2
- [ ] **V5** `pnpm test` / `pnpm typecheck` / `pnpm --filter @okashi/desktop build` 全绿
- [ ] **V6 引用完整性**：
      `grep -rn "outputs/" .`（排除 `change-log/0.17.4|0.22.0|0.27.0|0.32.0|0.32.1|0.32.2`、
      `.trellis/workspace/`、`.workbuddy/memory/2026-*.md`、`.trellis/tasks/archive/`）→ **0 命中**；
      再对每条新引用核对文件真实存在（复用 `change-log/0.32.3.md` 附节的核对方法）
- [ ] **V7** `ls outputs/` → 不存在；`git status --porcelain` → 干净

## 风险点与回滚

| 风险 | 缓解 |
| --- | --- |
| 漏改某处引用 → 新悬空引用 | V6 的 grep + 存在性核对兜底 |
| `git mv` 后 `scripts/` 内相对路径失效（如引用 `../packages/...`） | S1/S2 迁完逐个试跑（V1、AC4） |
| 参数化脚本在无 `dist` 的机器上静默失败 | S4 强制 dist 探测 + `exit 2` 明确提示 |
| 提交时钩子再次删工作区文件 | P0 确认 `--no-stash`；改动全部 `git add` 后再提交 |

**回滚**：`git revert <commit>`；无 schema、无数据、无产品行为变更，**不需要**重建索引。

## start 前的跟进检查

- [ ] `prd.md` / `design.md` / `implement.md` 三件齐备，开放问题已由用户决策（4 个验收脚本 → 全部迁 `scripts/`）
- [ ] `implement.jsonl` / `check.jsonl` 填入真实 spec 条目（seed 行删除）
- [ ] 用户已**显式批准**本轮规划摘要
