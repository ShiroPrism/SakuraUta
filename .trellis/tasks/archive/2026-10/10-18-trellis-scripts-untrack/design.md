# 技术设计

## 范围与边界

- 只处理 Git 跟踪与历史，不删除磁盘上的 `.trellis/scripts/`。
- 只忽略 `.trellis/scripts/`；根目录 `scripts/` 是项目开发脚本，必须继续跟踪。
- 远端不接收本次历史重写结果，禁止 push 或 force-push。
- 使用 `git filter-repo --path .trellis/scripts/ --invert-paths` 处理本地 refs；它不会自动推送远端，但会直接改写工作树、提交、标签与 reflog。
- 历史重写前必须在仓库外保存工作区脚本快照；只创建仓库内 backup tag 不足以保护未提交文件。

## 实际数据流与执行顺序

1. 归档 `10-16-netease-account-login` 并提交相关 journal，形成重写前工作提交；原始 `main` HEAD 为 `9348b7c`。
2. 创建四个 annotated backup tags，随后对全部 refs 执行 filter-repo。
3. filter-repo 将提交历史中的 `.trellis/scripts/` 清零，同时删除工作树中的整个目录。
4. 仓库内 backup tags 被 filter-repo 一并重写，不再包含脚本；旧 reflog 也被清除，无法从本地 Git 还原未提交差异。
5. 通过临时 mirror 验证远端 `9348b7c` 可读取脚本快照；为恢复本地命令能力，从全局 Trellis `0.6.17` 安装模板恢复 28 个脚本。
6. 重写后的本地历史保留 `10-16-netease-account-login` 归档与产品修复提交；脚本工作树不进索引。
7. 新增精确忽略规则、任务记录、运维规范与 change-log，然后复验、归档本任务并记录 journal。

## 兼容性与风险

- 提交 SHA 会全部改变；本地分支、tag 和待推提交都会受影响。
- `origin/main` 仍保持旧提交；本地历史与远端将分叉，后续普通推送会被拒绝，必须由用户在明确预览后决定是否强推。
- filter-repo 会直接重置/清理被过滤路径的工作树内容，**annotated tags 与 reflog 不能作为未提交文件的安全备份**。
- 当前 `.trellis/scripts/` 来自模板恢复，不包含原工作区的未提交用户修改；`.trellis/.version`（`0.6.14`）与模板版本（`0.6.17`）不一致，完整升级需另案评估。
- `git rev-list --all --objects` 仍会看到旧 `origin/main` 与 Codex turn-diff tree refs。前者是预期的未推送基线，后者是会话检查点；它们不是本地项目分支的历史残留。

## 验证策略

- 本地历史验证：逐个检查 `refs/heads/*`、`refs/tags/*` 的 `git ls-tree -r --name-only <oid> -- .trellis/scripts` 为空；`main` 的 `git rev-list main --objects` 也不得含路径。
- 边界验证：单独审计 `refs/remotes/*` 与 `refs/codex/*`，确认残留来源无误报。
- 工作树验证：确认 `.trellis/scripts/` 文件存在且可执行 Trellis 命令。
- 忽略规则验证：`git check-ignore -v .trellis/scripts/task.py` 应命中规则；`git check-ignore -v scripts/check-architecture.mjs` 应不命中。
- 状态验证：`git status --short` 不再包含 `.trellis/scripts/`。
- 过程验证：确认未执行 push / force-push；远端引用未改变。

## 回滚

- 本地 `main` 旧对象在仓库内已不可依赖；需要旧工作树时使用临时 mirror / 远端备份，不要假定本地 tag 或 reflog 可用。
- 若清理后 Trellis 命令不可运行：从全局 Trellis 安装模板恢复，或从临时 mirror 的对应版本取脚本；不要提交恢复出的本地脚本。
- 若用户后续决定恢复远端一致性：需单独确认是否将重写后的 `main` 强制推送；本任务不代为执行。
