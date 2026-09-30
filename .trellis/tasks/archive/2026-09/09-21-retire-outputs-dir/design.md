# design.md — 退役 outputs 目录

## 1. 边界与改动面

| 类别 | 内容 |
| --- | --- |
| **新增** | `tests/video-subtitle-pairing-check.mjs`（参数化检查）、`scripts/run-eslint.mjs`、`scripts/cdp-shot.mjs`、`scripts/verify-batch-a.mjs`、`scripts/verify-batch-b.mjs`、`scripts/verify-corpus-revision.mts`、`scripts/verify-lyric-text.mts`、`docs/incident-2026-09-14-git-history-loss.md`、`docs/video-naming-debt-audit-2026-09-19.md`、`docs/video-naming-refactor-plan-2026-09-19.md`、`change-log/0.32.4.md` |
| **修改** | `.gitignore`（加 `outputs/`）、根 `package.json`（加检查入口）、`AGENTS.md`、`apps/desktop/AGENTS.md`、`.trellis/spec/guides/index.md`、`docs/adr/0018-*.md`、`docs/adr/0030-*.md`、`change-log/0.32.3.md`、`resource/git-sync-2026-09-18.md`、`apps/desktop/src/renderer/composables/useWindowControls.ts`（**仅 1 行注释**）、活记忆 3 个（`MEMORY.md` / `MEMORY-verification.md` / `MEMORY-schema.md`） |
| **删除** | `outputs/` 整个目录（12 个跟踪文件 + 2 个 gitignored 日志） |
| **明确不改** | `change-log/0.17.4 / 0.22.0 / 0.27.0 / 0.32.0–0.32.2`、`.trellis/workspace/makeinu/journal-1.md`、`.workbuddy/memory/2026-*.md` 历史日志、`.trellis/tasks/archive/**` —— **历史文档记录当时事实，不篡改** |

**零产品行为变更**：唯一动到的产品文件是 `useWindowControls.ts` 的**一行注释**。

## 2. 为什么不做 git 历史重写（R2 的依据）

用户原始诉求包含「把 outputs 从**整个 git 提交历史**里删除」。逐字执行 = `git filter-repo --path outputs --invert-paths`
= 重写全部 commit。**本仓库有实证表明这类操作会炸：**

`outputs/git-incident-2026-09-14.md`（本次将迁往 `docs/`）原文：

> `git stash -u` … 触发 `git gc --auto`。该 gc 正在 **`pack-refs --prune` + `prune`** 的过程中被 **SIGTERM** 杀死
> …… 于是留下：`refs/heads/` 整个消失、`objects/XX/` 松散对象全部为空 …… **reflog 里的 13 个提交，
> 对象已被删除、不可恢复**。

那次是靠「远端 + WorkBuddy 文件快照逐字节重建」才救回来的。而 filter-repo 需要走的正是同一族底层操作：
重写每个 commit → 覆盖 refs → `reflog expire` → `gc --prune=now`。**中途被 SIGTERM 打断 = 同样的损毁**。
本环境的命令超时打断是常态（本次会话里 `ls Y:/…`、`wc -l` 都触发过 hook 超时）。

另有两项事实加重代价：① `.git/filter-repo/` 已存在 → 该仓库**被 filter-repo 处理过一次**；
② `origin/main` 已有历史 → 重写后本地与远端分叉，必须 `force push`。

⇒ **本任务只做当前树移除**（`git rm -r outputs` + `.gitignore` 加 `outputs/`），历史里仍留有旧提交 ——
那是**历史事实**，不影响日常使用。若确需抹除，另立任务，前置条件：完整 `.git` 备份 + 确认能一次跑完不被打断
+ 与 origin 分叉的处理方案。

## 3. 参数化检查脚本（R4 的核心设计）

### 3.1 两种模式、同一套断言

```
node tests/video-subtitle-pairing-check.mjs              # 合成夹具模式（默认，环境无关）
node tests/video-subtitle-pairing-check.mjs --root <dir> # 真实视频根模式
node tests/video-subtitle-pairing-check.mjs --help       # 用法
```

| 模式 | 数据源 | 断言 |
| --- | --- | --- |
| **合成（默认）** | `mkdtemp` 现造：1 个 `.mkv` + 同名 `.scjp.ass` + `.tcjp.ass` | `songs.length === 1`、`subtitleFiles.length === 2`、首选 `.scjp.ass`、`langSuffix` 为 `scjp`/`tcjp`、`unavailableDirs` 为空 |
| **真实根** | `--root <dir>` 指定的视频根（如那个 alist 挂载目录） | 有字幕的视频条目数 ≥ 1、每集恰 1 份首选、`unavailableDirs` 为空、首选后缀是语言码 |

两种模式**共用同一个 `assertPairing(root)`**，差别只在于「谁造的 root」—— 这是"环境无关"的落点：
不传路径时它退化成一个自包含的夹具检查，任何机器都能跑；传了路径就保留原探针的真实数据能力。

### 3.2 退出码与前置检查

- `0` 全过 / `1` 断言失败 / `2` 用法错误或前置条件缺失。
- ⚠️ 脚本 import 的是 `packages/indexer/dist/scanner.js`（包间解析走 dist，AGENTS 既有约定）。
  启动时先探测 dist 是否存在，缺失则打印
  `请先运行 pnpm --filter @okashi/indexer build` 并 `exit 2` —— **不静默失败**。
- 参数解析用最小实现（只认 `--root <path>` / `--help`），不引第三方依赖。

### 3.3 刻意**不做**的事

- **不把旧口径对拍（`--compare-old`）写进脚本**。原探针的 `[3]` 段（修复前口径复刻）用于证明
  「探针抓得住这个 bug」，属于**一次性取证**，方法与结论已固化在 `change-log/0.32.3.md`；
  日常检查脚本只做正向断言，避免为了保留对拍而把旧逻辑抄进仓库。
- **不在脚本里写任何绝对路径**（原 `Y:\夸克网盘\…` 硬编码是本次要消灭的缺陷本身）。

## 4. 根 `tests/` 的定位与跑法（R5）

| 目录 | 内容 | 谁跑 |
| --- | --- | --- |
| `packages/*/tests/` | 单元测试（合成夹具、无外部依赖） | `pnpm test` 自动跑 |
| **根 `tests/`（本次启用）** | **参数化检查脚本**：默认合成夹具自检，可选接真实路径 | 手工 / `pnpm check:subtitle-pairing` |

根 `package.json` 新增：

```json
"check:subtitle-pairing": "node tests/video-subtitle-pairing-check.mjs"
```

⚠️ **必须在文档里写明**：`pnpm test` 是 `pnpm -r --filter ./packages/* run test`，**不会**跑到根 `tests/` ——
否则这里会变成下一个"死脚本"目录。（这正是 `outputs/` 的前车之鉴。）

## 5. 迁移方式

- 保留类文件一律用 **`git mv`**（保留 rename 检测，历史可追）：`scripts/*`、`docs/*`。
- 删除类（`desktop-player-ui-update-summary.md`、`electron-view.png`、两个 `.log`）直接 `git rm`（`.log` 本就未跟踪，直接删文件）。
- 全部迁完后 `outputs/` 目录为空 → `.gitignore` 加 `outputs/`，`git rm -r outputs` 收尾。

## 6. 文档同步矩阵（R8）

| 文件 | 改什么 |
| --- | --- |
| `apps/desktop/src/renderer/composables/useWindowControls.ts:16` | 注释里的 `（outputs/probe-14-…mjs）` → 去掉路径，改为「（该探针已丢失，见 `change-log/0.32.2.md`）」 |
| `AGENTS.md` / `apps/desktop/AGENTS.md` | 把「跑 `outputs/xxx`」统一改为新路径或「该脚本已迁至 `scripts/`／已丢失」 |
| `.trellis/spec/guides/index.md:78` | `outputs/probe-15-*.mjs` → `tests/video-subtitle-pairing-check.mjs` |
| `docs/adr/0018-*.md`（2 处） | `outputs/verify-corpus-revision.mts` → `scripts/verify-corpus-revision.mts` |
| `docs/adr/0030-*.md`（1 处） | 输入文档 `outputs/video-naming-*.md` → `docs/video-naming-*.md` |
| `change-log/0.32.3.md` | 探针路径 → `tests/video-subtitle-pairing-check.mjs`；日志引用改述（日志随 outputs 移除） |
| `resource/git-sync-2026-09-18.md` | 事故档案路径 → `docs/incident-2026-09-14-git-history-loss.md` |
| 活记忆 3 个 | 路径同步 + 新增纪律：「回归检查一律放根 `tests/` 且必须环境无关；工具放 `scripts/`；不再新建 `outputs/` 式目录」 |

## 7. 回滚

- 纯文件移动 + 1 条 gitignore + 1 行注释 → `git revert <commit>` 即可，**不需要**任何数据/索引回滚。
- 迁移期间的最大风险是"漏改引用"（产生新的悬空引用）→ 由 AC6 的核对脚本兜底。

## 8. 验证策略

| 层 | 手段 | 判据 |
| --- | --- | --- |
| 脚本自身 | `--help` / 无参数 / `--root <真实根>` 三模式 | 退出码分别为 0/0/0；未知参数 2 |
| 环境无关性 | 在**不传任何路径**、且临时目录被清空的情况下重跑 | 退出码 0（证明不依赖外部盘） |
| 门禁 | `pnpm test`、`pnpm typecheck`、`pnpm --filter @okashi/desktop build` | 全绿 |
| 引用完整性 | grep `outputs/` 排除历史文档 → 0 命中；再核对每条新路径**文件真实存在** | 0 悬空 |
| 目录退役 | `ls outputs/`、`git status --porcelain` | 目录不存在、工作区干净 |
