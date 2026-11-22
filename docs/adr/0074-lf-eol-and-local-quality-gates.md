# ADR-0074: 统一 LF 换行与本地质量门禁

- **Status:** Accepted
- **Date:** 2026-11-22

## Context

SakuraUta 是个人维护的 Windows 桌面项目，仓库为私有，暂不启用远程 CI。当前仓库的 Git 索引已经是 LF，但本机工作区长期混合：1154 个 CRLF、800 个 LF、7 个 mixed。原因是全局 `core.autocrlf=true` 会把检出写成 CRLF，而 Trellis、Prettier、编辑器等工具又写入 LF；仓库没有全局 `text` / `eol` 规则，Prettier 还是 `endOfLine: "auto"`，所以两者都没有收敛。

混合行尾已经造成过真实问题：grammar fixture 是字节级 golden，Windows 检出的 CRLF 会让 accepted translation baseline 失效；`lint-staged` 的 stash 机制也曾在 Windows + `core.autocrlf` 下删除工作区文件（`change-log/0.32.3.md`）。

同时，`.husky/pre-commit` 只存在于本机、未入库；`.github/workflows/ci.yml` 也仅存在于本机并被 `.gitignore` 的 `.*/` 忽略。结果是“质量门禁”既没有共享的远程层，也没有可复现的本地层。

## Decision

### 1. 文本文件统一 LF

`.gitattributes` 增加：

```gitattributes
* text=auto eol=lf
*.bat text eol=crlf
*.cmd text eol=crlf
```

- 所有文本文件在索引与工作区都使用 LF。
- 未来可能入库的 `.bat` / `.cmd` 保留 CRLF；当前没有匹配文件。
- `tests/fixtures/lyrics-grammar/**/*.lrc` 继续显式 `text eol=lf`。
- `tests/fixtures/lyrics-grammar/repetition/.gitattributes` 的 `-text` 继续保留，字节级 golden 不受全局规则影响。

### 2. 编辑器与格式化器跟随

- 新增根 `.editorconfig`：UTF-8、LF、2 空格、末尾换行、去除行尾空白；Markdown 保留行尾空白；Python 4 空格。
- `.prettierrc.json` 的 `endOfLine` 改为 `"lf"`。
- `.prettierignore` 忽略 `.trellis/` 与 `tests/fixtures/`，避免格式化生成文件与字节敏感 fixture。

### 3. 本地门禁入库

- `.gitignore` 只放行 `.husky/pre-commit` 与 `.husky/pre-push`；`.husky/_/` 继续忽略。
- `pre-commit` 只对 staged 文件跑 lint-staged，保留 `--no-stash`。
- `pre-push` 执行 `pnpm check`。
- `pnpm check` = `lint` + `format:check` + `typecheck` + `check:architecture` + `check:agents-budget`。
- 完整 `pnpm test` 不进 hook：当前在本机默认并发下会 OOM，且耗时不适合每次 push。

### 4. 远程 CI 暂不启用

- 仓库为私有、个人维护，GitHub Actions 的私有仓库分钟额度与维护成本不划算。
- `.github` 继续本地忽略；不恢复、不新增 workflow。
- 接受“本地门禁可被 `--no-verify` 绕过”的代价；这是当前单人项目的明确取舍。

### 5. 格式化范围

`format` / `format:check` 覆盖：

- `apps/**` 的 TS / Vue / CSS / HTML / MJS / CJS / JSON。
- `packages/**` 的 TS / JSON。
- `scripts/**` 与根 `tests/**` 的 JS / MTS / CTS。
- 根配置与 `pnpm-workspace.yaml`。

不覆盖 Markdown、`change-log`、`.trellis` 与 `tests/fixtures`。`lint-staged` 同步补上 `.mts` / `.cts`。

## Consequences

**预期优点：**

- Windows / Linux 检出结果一致，fixture 与哈希不再受行尾影响。
- Prettier、ESLint、diff、blame 的输入稳定；工作区不再长期混合。
- 新 clone 只要 `pnpm install` 就能得到 pre-commit / pre-push；本地门禁可复现。
- 不消耗 GitHub Actions 分钟，不维护远程 workflow。

**代价与风险：**

- 一次性重写工作区文件；执行前必须确认工作区干净。
- pre-push 会增加约 1 分钟；紧急时可用 `git push --no-verify`。
- 没有远程兜底：绕过本地 hook 或忘记推送前检查时，问题只能在本地发现。
- 全量 `pnpm test` 仍可能 OOM；本 ADR 不解决测试并发，只把 `pnpm check` 作为静态门禁。

## Alternatives

- **保持 Windows CRLF**：否决。Husky shell 脚本、Node 工具与 fixture 哈希都更偏好 LF；跨平台贡献时还会再次分叉。
- **维持 `endOfLine: "auto"`**：否决。它只跟随文件现有行尾，不会收敛混合状态。
- **只写 `.gitattributes`，不做本地 hook**：否决。规则没有执行入口，漂移会重新出现。
- **恢复完整 GitHub Actions CI**：暂缓。私有仓库额度、个人项目维护成本与当前 `pnpm test` OOM 使收益不足；未来若恢复协作或发布自动化，再单独评估。

## Follow-ups

- 修复 root `pnpm test` 的并发/OOM（`--test-concurrency=1` 已在 indexer 验证有效）。
- 给 `@okashi/cli` 增加真实 smoke test，移除 no-op test。
- 收敛 `.nvmrc` 24 与 `engines` 的 Node 版本范围。
- 补齐 `packages/music-import` 在根 `AGENTS.md` / `packages/AGENTS.md` 的结构与职责说明。
