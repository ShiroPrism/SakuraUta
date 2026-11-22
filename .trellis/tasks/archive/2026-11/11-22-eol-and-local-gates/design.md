# 设计：统一 LF 与本地质量门禁

## 1. 目标与边界

本设计把“换行符”从一个靠机器默认值决定的偶然状态，改成仓库显式约束；把“提交前检查”从只存在于本机的 `.husky` 草稿，改成可跟踪、可复现的本地门禁。远程 CI 明确不在范围内。

边界：

- 不改产品行为、不改索引 / 搜索 / 播放 / 歌词逻辑。
- 不格式化 Markdown 正文，不碰字节敏感 fixture。
- 不恢复 `.github/workflows/ci.yml`，不新增 GitHub Actions。
- 不解决 `pnpm test` 的并发/OOM 问题，只把它记录为后续任务。

## 2. 四层约束

### 2.1 `.gitattributes`：硬约束

在文件顶部增加：

```gitattributes
* text=auto eol=lf
```

作用：

- Git 在提交时把文本文件规范为 LF。
- 在 Windows 上检出时也写 LF，不再依赖 `core.autocrlf`。
- `text=auto` 让 Git 自行识别二进制；现有仓库没有跟踪的图片 / 音频 / 可执行文件。

例外：

```gitattributes
*.bat text eol=crlf
*.cmd text eol=crlf
```

只对未来可能入库的 Windows 批处理生效；当前没有匹配文件。

保留：

```gitattributes
tests/fixtures/lyrics-grammar/**/*.lrc text eol=lf
```

以及 `tests/fixtures/lyrics-grammar/repetition/.gitattributes` 的 `*.json -text` / `*.lrc -text`。后者的优先级更高，继续保留字节级 golden。

### 2.2 `.editorconfig`：编辑器默认值

新增根 `.editorconfig`：

```ini
root = true

[*]
charset = utf-8
end_of_line = lf
insert_final_newline = true
indent_style = space
indent_size = 2
trim_trailing_whitespace = true

[*.md]
trim_trailing_whitespace = false

[*.py]
indent_size = 4

[*.{bat,cmd}]
end_of_line = crlf
```

它不负责强制，只让 VSCode / Cursor / JetBrains 等编辑器默认写出正确格式。

### 2.3 Prettier：格式化器

- `.prettierrc.json`：`"endOfLine": "lf"`。
- `.prettierignore` 增加 `.trellis/` 与 `tests/fixtures/`。
- 保留现有 `*.md`、`change-log`、`.github` 忽略。

`tests/fixtures/` 整体忽略，避免 `prettier --check .` 或未来误用 `prettier --write .` 改写字节敏感 JSON / LRC。

### 2.4 Git hooks + `pnpm check`：本地门禁

`.husky/pre-commit`：

```sh
pnpm exec lint-staged --no-stash
```

`.husky/pre-push`：

```sh
pnpm check
```

`package.json`：

```json
"check": "pnpm lint && pnpm format:check && pnpm typecheck && pnpm check:architecture && pnpm check:agents-budget"
```

pre-commit 保持秒级；pre-push 承担跨文件、跨包检查。完整 `pnpm test` 不进 hook，避免已知 OOM 和分钟级等待。

## 3. `.gitignore` 的放行方式

当前 `.*/` 会忽略所有点目录。采用与 `.agents` 相同的“目录 + 子项 + 反向放行”写法：

```gitignore
.*/

# 共享本地质量门禁：只放行自定义 hook，husky 生成的 _/ 继续忽略
!.husky/
.husky/*
!.husky/pre-commit
!.husky/pre-push
```

验证：

```bash
git check-ignore -v .husky/pre-commit
git check-ignore -v .husky/pre-push
git check-ignore -v .husky/_/h
```

前两个应无输出（可添加），第三个应命中 `.husky/*`。

## 4. 格式化范围

`package.json` 的 `format` / `format:check` 使用显式 glob，不使用 `prettier .`，原因是仓库里有字节敏感 fixture 和未知扩展名：

```text
apps/**/*.{ts,tsx,mts,cts,vue,css,html,mjs,cjs,json}
packages/**/*.{ts,tsx,mts,cts,json}
scripts/**/*.{mjs,mts,cjs,cts}
tests/**/*.{ts,mts,cts,mjs,cjs}
*.{json,mjs,mts,cjs,cts,yaml,yml}
```

覆盖：

- `apps/desktop/tests/**/*.mjs` 与 `apps/desktop/*.mjs`（由 `apps/**` 覆盖）。
- `packages/**/package.json`、`apps/desktop/package.json`。
- 根 `tests/**/*.mjs` 的 108 个脚本。
- 根配置与 `pnpm-workspace.yaml`。

不覆盖：

- `tests/fixtures/**/*.json` / `*.lrc`。
- Markdown 正文与 `change-log`。
- `.trellis/**`。

`lint-staged` 同步补上 `.mts` / `.cts`，并保留 JSON/CSS/HTML/YAML 的 Prettier 入口。

## 5. 一次性归一流程

前置：`git status --porcelain` 为空，编辑器没有未保存缓冲。

1. 改 `.gitattributes`。
2. `git add --renormalize .`：索引已全是 LF，预期不产生内容 diff。
3. `git checkout-index --force --all`：按新属性重写工作区文件。
4. `git ls-files --eol`：确认没有 `w/crlf` / `w/mixed`。
5. 如果 `git status` 出现内容 diff，先查明是属性变化还是实际改动，不做盲目提交。

注意：`checkout-index -a -f` 只覆盖已跟踪文件，不动未跟踪文件；它会重写磁盘文件，可能触发 watcher，执行前应停掉 dev server。

## 6. 提交拆分

1. `style: apply prettier to existing drift`：只含 5 个漂移文件。
2. `chore: enforce LF and local quality gates`：`.gitattributes`、`.editorconfig`、`.prettierrc.json`、`.prettierignore`、`.gitignore`、`package.json`、`.husky/*`、ADR-0074。

任务文件（`.trellis/tasks/...`）由 Trellis 管理；按仓库规则，活跃任务目录不入库。

## 7. 风险与回滚

- 如果一次性归一导致工作区异常：`git checkout -- .` 可恢复已跟踪文件；未跟踪文件不受影响。
- 如果 pre-push 太慢：先保留 `pnpm check`，后续可拆成 `check:fast` / `check:full` 或改为手动。
- 如果 `.husky` 放行规则误伤其他点目录：用 `git check-ignore -v` 逐项验证，规则顺序不要调换。
- 如果 `* text=auto eol=lf` 影响某个 fixture：用 `git check-attr` 定位，优先在该 fixture 目录加 `-text`，不要放宽全局规则。
