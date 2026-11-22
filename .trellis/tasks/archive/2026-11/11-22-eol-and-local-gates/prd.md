# 统一 LF 换行与本地质量门禁

## Goal

让文本文件的换行符、编辑器默认值和提交前检查在 Windows 本机上可复现：仓库统一 LF，格式化范围为代码、配置与测试脚本，`.husky` 本地门禁可跟踪，`pnpm check` 作为提交前/推送前的统一入口。远程 GitHub Actions 暂不启用。

## Background / Confirmed Facts

- Git 索引中的 1964 个文本文件已经是 LF，但本机工作区是 1154 CRLF / 800 LF / 7 mixed；原因是全局 `core.autocrlf=true` 与工具写入 LF 并存，且仓库没有全局 EOL 规则。
- `F:\SakuraUta\.gitattributes` 只有 grammar fixture 的 `.lrc` 规则；`F:\SakuraUta\.prettierrc.json` 是 `endOfLine: "auto"`；没有 `.editorconfig`。
- `F:\SakuraUta\.husky\pre-commit` 存在于本机但未跟踪：`git ls-files .husky` 为空；新 clone 不会得到 hook。
- `F:\SakuraUta\.github\workflows\ci.yml` 仅存在于本机并被 `.gitignore` 的 `.*/` 忽略；本任务决定继续不启用远程 CI。
- 当前有 5 个 Prettier 漂移文件：`apps/desktop/src/main/handlers/httpBody.ts`、`apps/desktop/src/renderer/components/ui/select/SelectItem.vue`、`SelectValue.vue`、`packages/nlp/src/reading-variants.ts`、`scripts/fetch-lindera-dicts.mts`。
- `pnpm lint`、`pnpm typecheck`、`pnpm check:architecture`、`pnpm check:agents-budget` 当前通过；root `pnpm test` 在本机默认并发下 OOM，`@okashi/indexer` 加 `--test-concurrency=1` 后 133/133 通过。该问题不在本任务修复。

## Requirements

### R1. 仓库统一 LF

- `.gitattributes` 增加全局 `* text=auto eol=lf`，让文本文件在提交与检出时都是 LF。
- 保留 `tests/fixtures/lyrics-grammar/**/*.lrc text eol=lf`；保留 `tests/fixtures/lyrics-grammar/repetition/.gitattributes` 的 `-text` 字节级例外。
- 为未来可能入库的 `.bat` / `.cmd` 预留 `text eol=crlf` 例外；当前仓库没有这类文件。
- 一次性把本机工作区归一为 LF，并验证 `git ls-files --eol` 不再出现 `w/crlf` 或 `w/mixed`。

### R2. 编辑器与格式化器对齐

- 新增 `.editorconfig`：UTF-8、LF、2 空格、末尾换行、去除行尾空白；Markdown 保留行尾空白；Python 使用 4 空格；`.bat` / `.cmd` 使用 CRLF。
- `.prettierrc.json` 的 `endOfLine` 改为 `"lf"`。
- `.prettierignore` 增加 `.trellis/` 与 `tests/fixtures/`，避免格式化 Trellis 生成文件与字节敏感 fixture。

### R3. 本地门禁可跟踪

- `.gitignore` 放行 `.husky/`，只跟踪自定义 hook；`.husky/_/` 继续由生成目录规则忽略。
- `.husky/pre-commit` 保持秒级：只对 staged 文件跑 lint-staged，保留 `--no-stash` 以规避 Windows + `core.autocrlf` 的删除事故。
- 新增 `.husky/pre-push`：推送前执行 `pnpm check`。
- 远程 CI 不恢复、不入库；`.github` 继续忽略。

### R4. 统一本地检查入口

- `package.json` 增加 `check` 脚本：`lint` + `format:check` + `typecheck` + `check:architecture` + `check:agents-budget`。
- `check` 不包含 `pnpm test`：完整测试仍手动执行，避免把已知 OOM 带进每次 push。
- `format` / `format:check` 覆盖 `apps/**`、`packages/**`、`scripts/**`、根 `tests/**` 与根配置；Markdown 继续排除。
- `lint-staged` 覆盖 `.ts/.tsx/.mts/.cts/.js/.jsx/.mjs/.cjs/.vue`，以及 JSON/CSS/HTML/YAML。

### R5. 现有漂移清理

- 先用独立 `style:` commit 修复 5 个 Prettier 漂移文件，不改行为。
- 再提交 EOL、格式化范围、hook 与 `pnpm check` 配置。

### R6. 文档与决策

- 新增 `docs/adr/0074-lf-eol-and-local-quality-gates.md`，记录 LF、四层约束、本地门禁与不启用远程 CI 的取舍。
- 不修改三份 `AGENTS.md`（root 1499/1500、packages 992/1000，预算已满）；门禁发现方式靠 hook 自身与 ADR。
- 本任务不升版本号、不写 change-log：这是开发工作流变更，不改变产品行为。

### R7. 验证

- `git ls-files --eol` 无 `w/crlf` / `w/mixed`。
- `git check-attr -a -- tests/fixtures/lyrics-grammar/repetition/source.lrc` 仍显示 `text: unset`。
- `pnpm format:check`、`pnpm lint`、`pnpm typecheck`、`pnpm check:architecture`、`pnpm check:agents-budget` 全绿。
- `pnpm --filter @okashi/nlp test` 与 `pnpm --filter @okashi/desktop build` 通过（5 个漂移文件中的 package / desktop 侧改动）。
- `git ls-files .husky` 同时包含 `pre-commit` 与 `pre-push`；`git check-ignore -v .husky/_/h` 仍命中忽略规则。

## Acceptance Criteria

- [x] 所有跟踪的文本文件在索引与工作区都是 LF；`git ls-files --eol` 无 CRLF / mixed。
- [x] 字节敏感 fixture 保持 `-text`，没有被 LF 规则改写；grammar `.lrc` 仍为 LF。
- [x] `.editorconfig` 与 Prettier `endOfLine: "lf"` 生效，`pnpm format:check` 通过。
- [x] `.husky/pre-commit` 与 `.husky/pre-push` 入库；新 clone 执行 `pnpm install` 后 husky 能挂上这两个 hook。
- [x] `pnpm check` 一条命令能跑完 lint、format、typecheck、architecture、agents-budget。
- [x] 5 个漂移文件先以纯格式化 commit 修复，行为不变。
- [x] 远程 CI 没有被恢复或新增；`.github` 仍为本地忽略。
- [x] 不触碰产品行为、不重建索引、不升版本号。

## Out of Scope

- GitHub Actions / 远程 CI 的额度、workflow 与分支保护。
- `pnpm test` 的并发/OOM 修复、`@okashi/cli` 空测试、Node engines 收敛、`packages/music-import` 文档补齐。
- Markdown / 文档正文的 Prettier 重排。
- 任何索引 schema、搜索召回、播放、歌词、TTS、Anki 的行为改动。

## Risks / Deferred

- `git checkout-index -a -f` 会覆盖已跟踪文件的工作区副本；执行前必须确认 `git status` 干净，且没有未保存的编辑器缓冲。
- pre-push 会增加约 1 分钟；必要时可用 `git push --no-verify` 临时绕过，但不应成为常态。
- 本地门禁可被 `--no-verify` 绕过，这是不启用远程 CI 的已知代价。
- 全量 `pnpm test` 仍可能 OOM；本任务用定向测试 + `pnpm check` 作为验收边界。

## Open Questions

- 无阻塞问题。
