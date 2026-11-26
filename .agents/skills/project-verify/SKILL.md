---
name: project-verify
description: "Verify changes in this repository (SakuraUta / okashi) before merge or after editing apps/desktop or packages. Use when the user asks 验证、回归、自测、check、跑门禁, after implementing desktop playback/lyrics/index/search/import/TTS/Anki/tokenizer/UI changes, or when a Trellis check subagent needs module-specific regression checklists. Maps changed files to domain references, requires command-output evidence, and reports pass/fail/blocked."
---

# Project Verify

本 skill 是本仓**模块级验证**的事实源。通用 lint / typecheck / spec 合规仍由 `trellis-check` 负责；本 skill 补三件事：改动路径 → 验证域的映射、本仓门禁的正确触发、必须实机 / DOM / PID 验证的项与证据标准。

## 何时使用

- 改完 `apps/desktop/**` 或 `packages/**`，准备自测或合并。
- 用户说「验证 / 回归 / 自测 / check / 跑一下门禁 / 合并前看一下」。
- Trellis check 子 agent 被派遣，且改动涉及桌面端或核心包。
- 要给某个模块的回归结论提供可复核证据。

## 何时不用

- 纯文档改动：跑 `pnpm check:architecture` + `pnpm check:agents-budget` 即可。
- 只需要 lint / typecheck / 单测：直接用现有命令或 `trellis-check`，不要为本 skill 再套一层。
- 业务需求判断、代码重构：本 skill 只验证，不做设计决策。

## 输入

1. 改动文件列表：`git diff --name-only` + `git status --porcelain`（未提交与已暂存都要看）。
2. 任务路径（若在 Trellis 任务内）：用于读取 `prd.md` / `design.md` / `implement.md`。
3. 用户给的限定范围（例如「只验歌词面板」）。

## 分级验证策略（小改动 vs 大变更 / 归档）

执行门禁前先判定变更规模，避免对局部改动反复执行全仓构建与全量门禁：

- **Tier 1（小改动 / 局部修复 / 迭代中，默认）**：
  - 必跑轻量架构门禁：`pnpm check:architecture`（约 1s）。
  - 仅跑受影响范围的局部检查：
    - 桌面端：`pnpm --filter @okashi/desktop typecheck` + 对应单测（如 `node --import tsx --test apps/desktop/tests/<file>.test.mjs`）+ 命中的专项门禁（如 `pnpm check:lyrics-grammar`）；按需用针对改动文件的 `eslint` / `prettier --check` 替代全仓检查；仅在需要实机启动或检查 `out/` 产物时跑 `pnpm --filter @okashi/desktop build`。
    - 核心包：`pnpm --filter @okashi/<pkg> typecheck` + `pnpm --filter @okashi/<pkg> test` + 命中的专项门禁（如 `pnpm check:search-recall`）；需在桌面端联调源码改动时仅构建对应包（`pnpm --filter @okashi/<pkg>... build`）。
  - **禁止**在每次小改动后重复执行全仓构建与全量 `pnpm check` / `pnpm check:renderer` / `pnpm test`。
- **Tier 2（大变更收尾 / 跨多包契约调整 / 合并或任务归档前）**：
  - 统一跑一次全仓构建与全量质量门禁：`pnpm build && pnpm check && pnpm check:renderer && pnpm test && pnpm --filter @okashi/desktop build`，并补齐命中域的实机/专项回归。

## 流程

### 1. 取改动

```bash
git status --porcelain
git diff --name-only
git diff --staged --name-only
```

把改动按 `apps/desktop/**`、`packages/**`、文档 / 脚本分类；忽略纯格式化噪声，但不要漏掉 `package.json` 与 `electron.vite.config.ts`。

### 2. 映射验证域

用下方「路径映射」把改动映射到 references。一个改动命中多个域时全部加载；命中不了时至少加载 `desktop-smoke.md` 或 `packages.md`。

### 3. 加载 references

只读命中的文件（一层深）。不要把全部 references 一次性读进来。

### 4. 跑静态门禁

先按「分级验证策略」选定 Tier 1 或 Tier 2 范围，再按下表执行对应命中的门禁；命令必须在仓库根执行。失败即停，先修再继续。

### 5. 跑实机 / 专项检查

按 reference 里的条目执行。需要 dev 实例时：

- 主进程 / preload 改动后**必须重启** `pnpm dev:desktop`，不能热重载。
- dev 实例 CDP 在 `127.0.0.1:9222`；`pnpm dev:desktop:browser` 只是开发辅助环境（能加载 + 控制台无 error），**不作产品验收**。
- 打包态验证用 `pnpm package:desktop` 的产物，索引族与取消重建必须在打包态跑一次。

### 6. 写证据报告

使用「报告格式」。每条 PASS 必须附证据；无法执行的项标 `BLOCKED`，写明原因与精确人工步骤，**不得标 PASS**。

### 7. 停止条件

- 任一 `FAIL`：停止后续非关联检查，先报告失败与证据。
- `BLOCKED` 超过 3 项：报告阻塞清单，等待主 agent / 用户补环境。
- 全部 PASS 或只有已说明的 BLOCKED：给出总结。

## 路径映射

| 改动路径 / 主题 | reference |
| --- | --- |
| 任意 desktop 改动 | `desktop-smoke.md` |
| `renderer/**` 播放 / 歌词 / 队列 / 影子 / 视频 / 音量 / 译文 | `desktop-playback.md` |
| `main/index.ts`、`preload/**`、`windows/**`、`App.vue`、shell composables、路由 | `desktop-shell.md` |
| `services/{libraryIndexer,indexTaskRunner,indexDb}.ts`、`workers/**` | `desktop-index.md` |
| `services/{searchRuntime,searchEngine}.ts`、`packages/search/**`、`packages/nlp/**` | `desktop-search.md` |
| `anki*` | `desktop-anki.md` |
| `tts*`、`useTts*`、插曲 owner | `desktop-tts.md` |
| `tokenizer*`、`dictionary*`、`useTokenizer*`、`useWordDetailPopup` | `desktop-tokenizer.md` |
| `importService.ts`、`packages/music-import/**`、`/api/import/*` | `desktop-import.md` |
| `remote*`、`/api/remote-*`、在线歌单 UI | `desktop-online-playlist.md` |
| `packages/**` | `packages.md`（+ 对应 desktop 域） |
| `components/ui/**`、依赖清单、图标 | `ui-components.md` |

## 门禁索引

| 命令 | 何时跑 |
| --- | --- |
| `pnpm check:architecture` | **任何改动**；含 ADR-0038 四条边界、召回单一实现、导入两条、UI 库唯一性 |
| `pnpm check:search-recall` | 改召回 / 候选 / 跨语言汉字 |
| `pnpm check:subtitle-pairing` | 改字幕解析 / 配对 |
| `pnpm check:subtitle-role-audit` | 改 ASS 角色推断 / 解码；默认真实样本需 `--root <dir>` |
| `pnpm check:playback-interlude` | 改 TTS、插曲 owner、影子播放 |
| `pnpm check:library-roots` | 改曲库路径校验 / 设置页换库 |
| `pnpm check:theme-tokens` | 改主题 / 颜色 token |
| `pnpm check:prototype-pages` | 删除 / 新增页面、原型页清理 |
| `pnpm check:lyrics-grammar` | 改歌词语法 sidecar |
| `pnpm check:app-shell` | 改 App shell / 侧栏 / 路由绑定 |
| `pnpm check:packaged-desktop` | 改打包配置 / 索引族 / 词典资源 |
| `pnpm check:window-state` | 改全屏 / 最大化状态同步 |
| `pnpm check:corpus-revision` | 改曲库版本 / 缓存失效 |
| `pnpm check:renderer` | 改 renderer 逻辑；跑桌面端单测集合 |
| `pnpm check:anon-playlist-import` | 改匿名歌单读取 / 导入 |
| `pnpm check:agents-budget` | 改三份 `AGENTS.md` |

`pnpm check:anon-playlist-import` 目前位于 `scripts/`（既有债），不要用 `tests/check-*.mjs` 通配推断门禁全集。

## 证据标准

- **命令类**：命令原文 + 退出码 + 关键输出片段。只写「构建通过」不算证据。
- **空转守卫**：`pnpm typecheck` / `pnpm test` 等聚合命令必须看到 `Scope: N of M` 与实际执行数；出现 `No projects matched`、0 tests 或没有任何包级输出，一律判 FAIL，不得判 PASS。root 脚本已于 2026-11-02 修为 `--filter "@okashi/*"`。
- **UI 类**：DOM 查询结果、`getComputedStyle` 实测值、`aria-*` 状态、截图路径；不要用「看起来正常」。
- **进程 / 锁类**：PID 实测（任务管理器或 `Get-CimInstance`）、锁文件内容、退出码。
- **数据库类**：行数 / `library-revision` 前后对比。
- **跨层类**：请求 / 响应形状或调用链证据。
- **BLOCKED**：写清缺什么环境、为什么无法执行、人工执行的精确步骤。

## 报告格式

```markdown
## Verification Report

- Task: <path 或 "ad-hoc">
- Changed files: <list>
- Domains: <desktop-playback, packages, ...>

| # | 检查项 | 结果 | 证据 | 备注 |
| --- | --- | --- | --- | --- |
| 1 | `pnpm check:architecture` | PASS | exit 0；`[arch-gate] ... violations=0` | — |
| 2 | 歌词面板首屏定位 | BLOCKED | 无 dev 实例 | 需 `pnpm dev:desktop` 后按 reference 步骤实测 |

### Blocked

- <项>：<原因>；人工步骤：<steps>

### Summary

PASS <n> / FAIL <n> / BLOCKED <n>
```

## 子 agent 派遣契约

主 agent / Trellis 派遣时，提示词必须包含：

```text
Active task: <task path 或 "none">
Use .agents/skills/project-verify/SKILL.md.
Changed files: <paths>
Domains: <从路径映射得出>
Read only: references/<file1>.md, references/<file2>.md
Run: <gates>
Do not commit. Do not refactor. Return the Verification Report format from SKILL.md.
```

规则：

- 子 agent 禁止 `git commit` / `push` / `merge`。
- 只允许修 lint / 类型级机械问题；行为与设计问题只报告。
- 主 agent 复核子 agent 的结论，不把「子 agent 说 PASS」当作唯一证据。
- 需要独立评审时，派遣一个没参与实现的 check 子 agent。

## 维护规则

- 每个域的事实源就是本目录的 reference；改验证要求时改 reference + change-log，不回写 AGENTS 正文。
- reference 只保留可执行检查与判据；实现细节引用 `file:line`、ADR、change-log，不复制代码。
- 新增 reference 必须满足：该域有稳定、可重复的验证项；否则先放进对应 reference 的「其他」小节。
- 保持一层深：不要引用 `references/sub/...`。

## References

| 文件 | 覆盖 |
| --- | --- |
| `references/desktop-smoke.md` | 通用 build / 启动 / 搜索 / 播放 / 歌词联动；传输 / apiClient / 浏览器模式底线 |
| `references/desktop-playback.md` | 歌词、播放队列、影子播放、视频单句、字幕结束时间、音量 / 倍速 / 补偿、译文与文本可选性 |
| `references/desktop-shell.md` | App shell、路由绑定、全屏标题栏、外壳标题栏、窗口状态单例 |
| `references/desktop-index.md` | 索引族 / worker / 取消重建、两层写锁、数据库访问、曲库路径校验、进度事件 |
| `references/desktop-search.md` | 召回 golden、跨语言汉字 |
| `references/desktop-anki.md` | Anki 200 + `AnkiSubmitResult` 契约 |
| `references/desktop-tts.md` | TTS 朗读 / 插曲 owner / 引擎回收 |
| `references/desktop-tokenizer.md` | 分词调试页、token 口径、词典配置 / 下载 / 删除 / 试跑、CTA |
| `references/desktop-import.md` | 外部歌单导入 |
| `references/desktop-online-playlist.md` | 在线歌单 / 远程曲目 |
| `references/packages.md` | 核心包验证底线与专项回归 |
| `references/ui-components.md` | UI 原语复用 / 可访问性 / 图标 / 依赖 |
