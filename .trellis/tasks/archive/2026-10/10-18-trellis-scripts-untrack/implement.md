# 实施计划

## 执行顺序

- [x] 1. 记录原始 `HEAD`、refs，并创建本地备份引用（事后确认 backup tags 被重写，不能恢复脚本）。
- [x] 2. 确认旧任务归档与 journal 已提交，工作区仅剩预期文件。
- [x] 3. 更新 `.gitignore`，只忽略 `.trellis/scripts/`。
- [x] 4. 执行 `git filter-repo --path .trellis/scripts/ --invert-paths`，清理本地提交历史。
- [x] 5. 从全局 Trellis `0.6.17` 模板恢复工作树脚本，运行 Trellis 命令和忽略规则双向验证。
- [x] 6. 记录 filter-repo 删除工作树、backup tags 失效与未提交差异不可恢复的事故。
- [ ] 7. 将任务文件、spec、change-log 与 `.gitignore` 变更整理为最终提交；不得 amend 旧工作提交。
- [ ] 8. 再次验证本地分支/标签不含 `.trellis/scripts/`，并归档本任务、追加 journal。
- [ ] 9. 输出原始/新 HEAD、远端残留、未推送状态及后续 force-push 提醒。

## 验证命令

```bash
git check-ignore -v .trellis/scripts/task.py
git check-ignore -v scripts/check-architecture.mjs
git ls-files .trellis/scripts
git rev-list main --objects | rg '^[0-9a-f]+ \\.trellis/scripts/'
git for-each-ref --format='%(objectname) %(refname)' refs/heads refs/tags
git for-each-ref --format='%(objectname) %(refname)' refs/remotes refs/codex
python ./.trellis/scripts/task.py validate .trellis/tasks/10-18-trellis-scripts-untrack
python ./.trellis/scripts/task.py list --mine
git status --short
git log --oneline -8
```

## 风险文件

- `.gitignore`
- `.trellis/tasks/10-18-trellis-scripts-untrack/`
- `.trellis/spec/guides/repository-architecture-and-operations.md`
- `change-log/0.48.3.md`
- 本地 Git refs / reflog / 备份标签（不提交）

## 回滚点

- 执行 filter-repo 前：确认备份标签存在且指向原始 `HEAD`。
- 已确认仓库内备份标签会被 filter-repo 重写；后续同类操作必须在仓库外做文件快照或 mirror。
- filter-repo 后发现问题：立即停止，不执行 `git reset --hard`；按临时 mirror / 远端基线恢复。
- 归档/bookkeeping 失败：保留工作区文件，先修正任务记录，再按顺序生成 bookkeeping 提交。
