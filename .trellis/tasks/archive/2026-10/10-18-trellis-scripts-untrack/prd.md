# 清理 Trellis 脚本的 Git 跟踪

## Goal

将 .trellis/scripts/ 从全部 Git 历史中移除并从当前工作树取消跟踪，新增忽略规则；保留根 scripts/ 业务工具，确保本地 Trellis 命令仍可运行。

## Requirements

- R1：将 `.trellis/scripts/` 从 Git 跟踪和本地项目分支/标签历史中移除；不得错误忽略仓库根目录 `scripts/`。
- R2：更新仓库级 `.gitignore`，明确只忽略 `.trellis/scripts/`，保留 `.trellis/spec/`、`.trellis/tasks/`、`.trellis/workspace/` 等协作资料继续可追踪。
- R3：历史清理前创建本地可恢复备份引用；不修改或强制推送远端分支。
- R4：保留当前磁盘上的 `.trellis/scripts/` 文件，使 Trellis 命令在清理后仍能直接运行。
- R5：清理后确认本地项目分支、标签和提交历史中不存在 `.trellis/scripts/`，普通 `git status` 不再出现脚本变动。
- R6：把清理后新增的任务归档与 journal 记录纳入同一批历史清理，确保这些新提交也不重新引入脚本目录。
- R7：如实记录未被重写的远端跟踪引用与 Codex 临时 tree refs，不把“保留的远端基线”误报为清理失败。

## Acceptance Criteria

- [x] AC1：`.gitignore` 只新增/调整 `.trellis/scripts/` 规则，根 `scripts/` 仍被 Git 正常追踪。
- [x] AC2：`git ls-files .trellis/scripts` 在清理后为空。
- [x] AC3：本地 `refs/heads/*` 与 `refs/tags/*` 的逐引用树检查均不含 `.trellis/scripts/` 路径。
- [x] AC4：`.trellis/scripts/task.py` 等本地文件仍存在，`python ./.trellis/scripts/task.py list --mine` 可运行。
- [x] AC5：记录原始/新 `HEAD`、远端恢复镜像与脚本恢复来源；同时明确 Git 备份标签已被 filter-repo 重写，不能恢复脚本。
- [x] AC6：`git status --short` 不再显示 `.trellis/scripts/` 内的未提交变动；根 `scripts/` 文件没有被忽略。
- [x] AC7：没有执行 push / force-push；工作提交与归档、journal 记录顺序清晰可追溯。
- [x] AC8：`refs/remotes/origin/main`（`9348b7c`）仍保留旧历史，作为未推送基线显式登记；不把它计入本地分支清理范围。
- [x] AC9：`.trellis/scripts/` 工作树已从全局 Trellis `0.6.17` 模板恢复；原始未提交脚本差异无法从本地 Git 恢复，已写入事故记录。

## Notes

- 这是本地 Git 历史维护任务，不涉及产品运行时行为。
- 用户已选择“重写本地 `main` 历史”的方案；远端 `origin/main` 不在此次推送范围内。
- `.trellis/scripts/` 属于本地 Trellis 工具，不作为仓库协作产物跟踪；归档任务与 journal 仍按 Trellis 约定追踪。
- 原始本地 `main` HEAD：`9348b7cade23e36642034cb39fd3ecac52396ba5`。
- 历史重写后的本地 `main` HEAD：`f1c12fc`（本任务的最终 bookkeeping 提交会继续前移）。
- 恢复镜像：`C:\Users\lovelive\AppData\Local\Temp\SakuraUta-trellis-scripts-recovery`，内容对应原始 `9348b7c`；另有远端未推送基线 `refs/remotes/origin/main`。
- 事故：`git filter-repo` 同步删除工作区的 `.trellis/scripts/`，并重写了事前创建的 annotated backup tags、清除了旧 reflog；因此原始未提交脚本差异不可恢复。当前脚本来自全局 Trellis `0.6.17` 安装模板，而 `.trellis/.version` 仍为 `0.6.14`，不要据此直接执行完整 `trellis update`。
- 残留审计：普通本地分支/标签为 0；`refs/remotes/origin/main` 有 28 个脚本（旧远端基线）；3 个 `refs/codex/turn-diffs/*` tree refs 各有 28 个脚本（turn-diff 检查点，不是项目历史）。
