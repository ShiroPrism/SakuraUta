# 实施清单

> 状态：全部完成。验证证据见 `verification.md`；未勾选项保留为计划清单，不代表未执行。

## 0. 准备

- [ ] 确认当前分支为 `codex/eol-and-local-gates`，`git status --porcelain` 为空。
- [ ] 确认没有正在运行的 `pnpm dev:desktop` / watcher；一次性归一需要重写工作区文件。
- [ ] 阅读 `prd.md`、`design.md`。

## 1. 配置与脚本

- [ ] `.gitattributes` 顶部增加 `* text=auto eol=lf`；增加 `*.bat` / `*.cmd` 的 CRLF 例外。
- [ ] 新增 `.editorconfig`。
- [ ] `.prettierrc.json` 的 `endOfLine` 改为 `"lf"`。
- [ ] `.prettierignore` 增加 `.trellis/` 与 `tests/fixtures/`。
- [ ] `package.json`：
  - [ ] 增加 `format:check`。
  - [ ] 扩展 `format` 的 glob。
  - [ ] 增加 `check` 聚合脚本。
  - [ ] 扩展 `lint-staged` 的扩展名。
- [ ] `.gitignore` 放行 `.husky/`，只跟踪 `pre-commit` / `pre-push`；`.husky/_/` 继续忽略。

## 2. Hook

- [ ] 更新 `.husky/pre-commit`：保留 `pnpm exec lint-staged --no-stash`，补注释说明 staged-only 与 Windows 事故背景。
- [ ] 新增 `.husky/pre-push`：执行 `pnpm check`。
- [ ] 确认两个 hook 都是 LF，且没有 shebang 依赖（Husky v9 由 `h` 包装执行）。

## 3. 一次性归一

- [ ] `git add --renormalize .`，确认没有内容 diff。
- [ ] `git checkout-index --force --all`。
- [ ] `git status --porcelain` 仍为空（或只有预期的配置修改）。
- [ ] `git ls-files --eol` 无 `w/crlf` / `w/mixed`。
- [ ] `git check-attr -a -- tests/fixtures/lyrics-grammar/repetition/source.lrc` 仍为 `text: unset`。

## 4. 修复 Prettier 漂移（独立 commit）

- [ ] 对以下文件跑 Prettier，不做手工改写：
  - [ ] `apps/desktop/src/main/handlers/httpBody.ts`
  - [ ] `apps/desktop/src/renderer/components/ui/select/SelectItem.vue`
  - [ ] `apps/desktop/src/renderer/components/ui/select/SelectValue.vue`
  - [ ] `packages/nlp/src/reading-variants.ts`
  - [ ] `scripts/fetch-lindera-dicts.mts`
- [ ] `pnpm exec prettier --check` 上述文件通过。
- [ ] 只提交这 5 个文件：`style: apply prettier to existing drift`。

## 5. 文档

- [ ] 新增 `docs/adr/0074-lf-eol-and-local-quality-gates.md`。
- [ ] 不修改三份 `AGENTS.md`；不升版本号；不写 change-log。

## 6. 静态验证

```bash
pnpm format:check
pnpm lint
pnpm typecheck
pnpm check:architecture
pnpm check:agents-budget
pnpm check
```

- [ ] 全部通过；记录退出码与关键输出。
- [ ] `pnpm --filter @okashi/nlp test` 通过。
- [ ] `pnpm --filter @okashi/desktop build` 通过（纯格式化 + 配置改动，不做完整实机回归）。

## 7. Hook / 忽略规则验证

```bash
git ls-files .husky
git check-ignore -v .husky/pre-commit
git check-ignore -v .husky/pre-push
git check-ignore -v .husky/_/h
```

- [ ] `git ls-files .husky` 包含 `pre-commit`、`pre-push`。
- [ ] 前两个 `check-ignore` 无输出；第三个命中 `.husky/*`。
- [ ] `pnpm exec lint-staged --no-stash` 在无 staged 文件时退出 0（可用 `--debug` 观察）。

## 8. 提交

- [ ] `style: apply prettier to existing drift`（5 个文件）。
- [ ] `chore: enforce LF and local quality gates`（配置、hook、ADR）。
- [ ] 确认 `git status` 干净，`git log --oneline -3` 顺序正确。

## 9. 回滚点

- 配置提交前：`git checkout -- .` 恢复已跟踪文件。
- 归一后异常：先看 `git status`，不要直接 `git reset --hard`；未跟踪文件不会被 `checkout-index` 触碰。
- pre-push 太慢：临时 `git push --no-verify`，但不要删除 hook；后续再拆分 `check`。
