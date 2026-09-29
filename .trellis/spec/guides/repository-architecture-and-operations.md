# Repository Architecture and Operations Guide

This guide captures stable project knowledge migrated from AGENTS and changelog milestones.

## 1. Monorepo Architecture

- `apps/desktop`: Electron + Vue shell (UI, desktop runtime orchestration).
- `packages/*`: core Node-capable capabilities (CLI-invokable, testable, non-UI).
- `data`: runtime database, dictionaries, cache, user dictionary artifacts.
- `assets`: static mapping resources (for example kanji-variant maps).
- `doc/adr`: architecture decision records and historical rationale.
- `scripts`: operational and maintenance tooling.
- `test`: root-level **manual** regression checks (parameterized, environment-independent — the fixture-based default must pass on any machine; real paths only as an optional `--root` argument). `pnpm test` does **not** run them; every script here needs an explicit entry in the root `package.json` (for example `pnpm check:subtitle-pairing`). Unit tests stay in `packages/*/test/`.

## 2. Core Boundaries (Non-Negotiable)

- `packages/*` must remain independent from Electron/renderer dependencies.
- Electron is shell-only; keep Main, Preload/IPC, and Renderer responsibilities clear.
- NLP engine integration is centered in `packages/jp-nlp` (Lindera + language routing + reading/romaji/normalization).
- Prefer root-cause fixes over renderer-side symptom patches.
- API/IPC/data structure changes require synchronized caller and type declaration updates.

## 3. Operational Invariants

- **索引库 schema 命名有规范**：新建表/列前先读 `doc/adr/0030-index-schema-naming-conventions.md`
  （表名主体与单复数、外键、路径列、mtime 列、布尔列、时间戳单位、枚举列、代理主键共 9 条）。
  规范只约束**新对象**；既有反例已登记为债，不得顺手收敛。
  ⚠️ 同一 ADR 还纠正了一条会误导读者的旧陈述：SQLite **支持** `RENAME COLUMN` / `RENAME TO` / `DROP COLUMN`，
  改 schema 标识符**不需要重建索引库**。迁移走 `PRAGMA table_info` 探测 + 幂等 RENAME，且必须同时挂读路径自愈点。
  ⓘ **待办（有期限）**：0.30.0 引入的「新名优先 → 旧名兜底」只读探针（`resolveIndexColumn` 的旧名分支）在
  下一次任意索引运行后即失效，应当删除 —— 留着会成为新的考古层。
- Dictionaries are external assets; new environment setup includes `pnpm fetch:dicts`.
- **外部资产清单必须按「本地运行时绑定版本」选，不得取 latest**：
  - 词典：版本随 `lindera-nodejs` 绑定版本（ADR-0008/0020）。
  - VOICEVOX 语音模型（VVM）：`github.com/VOICEVOX/voicevox_vvm` 的 **release tag 就是 VOICEVOX CORE 版本号**，
    所以先 `GET /core_versions` 再按 `releases/tags/<core>` 取清单；仅 tag 404 才回落 `releases/latest` 并在 UI 警示
    （ADR-0037）。⚠️ 实测取 latest 的后果：把需要 core ≥0.16.2 的 `n0.vvm` 装到 core 0.16.0 的引擎上，
    `GET /speakers` 直接 500（而 `/version` 仍 200 —— 健康检查必须打**功能端点**，不能只打版本端点），
    整个朗读功能不可用，移出该文件重启即恢复。
  - **凡是我们执行了「装资产 + 重启运行时」，就必须做功能端点健康检查，失败自动回滚**：
    移到 `data/<…>/quarantine/` 保留取证（不要直接删）→ 二次重启 → 再检查；仍失败要把两个路径报给 UI。
    用户自己启动的运行时我们无权重启，则返回 `restart_required` + 模型名，UI 给「回滚该模型」按钮。
  - **本地已存在的资产一律视为 installed**，不得因 sha 与官方 asset 不同就提供「覆盖更新」——
    运行时自带的构建与仓库 asset 字节不同是常态（实测 `s0.vvm`：引擎自带 `e97971e3…` vs 仓库 `7f9c76d0…`，
    同一 core 版本），而覆盖资产正是上面那条能把运行时打挂的操作。资产管理只做「补缺 + 用户显式导入」。
- Changes touching indexing/tokenization/recall/schema must include a rebuild reminder:
  - `pnpm dev:cli -- rebuild`
- Search quality work should preserve project regression baseline:
  - `可愛い / かわいい`
  - `痛い`
  - `押し寄せる`
  - `仕込む`
  - `騙す / だます`
- Cross-language and kanji-variant regression baseline:
  - `梦 -> 夢`
  - `铁 / 鐵 -> 鉄`
  - `愛 / 風`

## 4. Desktop-Specific Guardrails

- Renderer must not directly use Node capabilities.
- Business data goes over HTTP (in-process `127.0.0.1:3001`, ADR-0038 decision 3); IPC carries
  native surfaces only (file dialogs / window controls / event pushes). Renderer-side entry points:
  - `apps/desktop/src/renderer/utils/apiClient.ts` (the only business client)
  - `apps/desktop/src/renderer/utils/audioUrl.ts` / `mediaUrl.ts` (media bytes — explicit exception)
- Keep bridge contracts consistent across:
  - `apps/desktop/src/main/index.ts` + `apps/desktop/src/main/handlers/*`
  - `apps/desktop/src/preload/preload.ts`
  - `apps/desktop/src/renderer/env.d.ts`
- The index family runs in a worker_thread (`src/main/workers/indexWorker.ts`) driven by
  `src/main/services/indexTaskRunner.ts`; never spawn `pnpm` / the CLI from the desktop app.
- The index DB is opened only through `src/main/services/indexDb.ts`; read paths are read-only
  (pooled read handles must not be closed by callers).
- Keep default development ports stable unless explicitly required (`5173`, `3001`, CDP `9222`).
- Restart the dev app **gracefully** (`(Get-Process electron).CloseMainWindow()`, then `taskkill` only as a
  fallback): force-killing Electron leaks the DevTools listen handle — port `9222` stays `LISTENING`
  after the process dies ("幽灵端口"), so the next instance cannot bind it
  (`Cannot start http server for devtools`) and CDP-driven checks fail until the machine is rebooted.

## 5. Validation Matrix

### Package-layer changes

- `pnpm typecheck`
- `pnpm test`
- `pnpm dev:cli -- search <keyword>` (smoke)

### Desktop-layer changes

- `pnpm --filter @okashi/desktop build`
- `pnpm check:architecture` (four boundary gates; exemptions must be retired, not relaxed)
- Manual verification: app startup, search, click-to-play, lyrics sync
- Index-family / worker changes: one incremental index + one rebuild on the **packaged** artifact
  (`pnpm package:desktop` or `.deploy-app`), plus one **cancelled** rebuild (no lingering InProgress)
- After editing `packages/*` sources: run `pnpm build` **before** desktop runtime verification —
  cross-package resolution goes through `dist`
- Validation cases asserting rejection/failure must use temp fixture dirs, never a real library root
  (see `change-log/0.37.0.md` incident record)

### Search / routing / NLP-sensitive changes

- Run regression set from section 3.
- Validate language-routing expectations for Japanese-song kanji lines (ADR-0010 behavior).

## 6. Milestone Knowledge from Changelog (Durable Summary)

- `0.1.x`: Node-first package architecture and CLI indexing/search baseline established.
- `0.2.x - 0.3.x`: desktop shell and modular renderer/composables architecture matured.
- `0.4.x - 0.8.x`: NLP engine evolution (kuromoji -> sudachi -> Lindera) and performance architecture upgrades.
- `0.7.x - 0.9.x`: two-phase indexing/enrichment, multilingual and kanji-variant search improvements, ranking and routing hardening.
- `0.9.3`: engineering health hardening (quality net, build-chain reliability, safety tightening).

Use changelog files for exact chronology. Use this guide for durable operational expectations.

## 7. Documentation Placement Rules

- Keep AGENTS concise: immediate guardrails and command-level obligations.
- Put detailed behavioral changes in `change-log/*`.
- Put stable coding and architecture conventions in `.trellis/spec/*`.
- **Artifact placement (no parallel artifact directories)**: do not recreate an `outputs/`-style catch-all directory. Route new artifacts by responsibility — hand-run regression checks → root `test/` (parameterized + environment-independent), reusable tooling → `scripts/`, reports / audits / incident archives → the Trellis task directory or `doc/`, runtime logs and screenshots → not committed. Anything a change-log or AGENTS verification clause will reference must be committed when written; one-shot diagnostic scripts are not committed. See `change-log/0.32.4.md`.
