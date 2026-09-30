# Git 仓库完整性事故记录（2026-09-14）

## 结论速览

- **所有文件内容完好**：工作区里 0.15.x → 0.19.0 的成果与本任务新增的 0.20.0 改动**全在**，一个文件都没丢。
- **本地提交历史受损且不可恢复**：`019371e` 之后的约 13 个提交，其**对象已被删除**，只剩 reflog 里的 SHA 字符串。
- 仓库已恢复到**可用状态**（`git status` / `git log` 正常），但 `refs/heads/main` 被指向最后一个可解析的提交 `019371e`。
- **尚未提交任何东西**，等用户决定怎么处理。

## 发生了什么

时间线（本地时间）：

| 时刻 | 事件 |
|---|---|
| ~10:30 | 会话开始；`git status` 正常，`git log` 能看到 `40a1df4 chore: record journal` 等提交，工作区干净 |
| ~12:15 | 仍可正常 `git status --short`（能列出本任务的改动） |
| ~12:19–12:20 | 执行了一条 `git stash -u -q && pnpm lint && git stash pop -q` 的复合命令；该命令因耗时过长被工具 **SIGTERM** 中断 |
| 12:20 | `.git/refs` 目录消失、`objects/XX/` 全部变空、`.git/logs` 与 `packed-refs` 仍完好 |

## 根因判断

`git stash -u` 在未跟踪文件很多时会触发 `git gc --auto`。该 gc 正在 **`pack-refs --prune` + `prune`** 的过程中被 SIGTERM 杀死（写 `.git/refs/*` 之前先删了松散 ref、并已清掉松散对象，而新的 `packed-refs` 尚未写入本地分支）——于是留下：

- `refs/heads/` 整个消失（`refs/heads/main` 指针丢失）
- `objects/XX/` 下松散对象全部为空
- `packed-refs` 只含 `refs/remotes/origin/*`
- 仅剩一个陈旧 pack（1754 个对象，最新到 `019371e`）

**这是本人在执行 `git stash` 时被超时打断导致的，不是外部进程或病毒。**

## 丢失的具体提交（对象已不存在）

reflog（`.git/logs/refs/heads/main`，14 条）里记录了这些顶端，但对象已无法解析：

```
c786c1c  f5c1ce5  c85ddf9  5ba1fa2  12271dd  ef8de1b  2184d95
743d78d  ← 0.18.0 歌词统计页 UI 重构
9dde556  ← 0.18.1 设置页 UI 重构
6163267  ← 0.19.0 分词调试页
2f7ac57  ← archive 09-14-tokenizer-page
67e03fb  ← chore: record journal（事故前 main 顶端）
40a1df4
```

`git fsck --full` 的输出与之一致：全部报 `invalid reflog entry`。

## 仍然完好的东西

- 工作区全部文件（含 0.19.0 的 `TokenizerView.vue`、`docs/adr/0019-*`、`change-log/0.19.0.md`，以及本任务的全部新增/改动）
- `.git/index`（暂存区状态）
- `.git/logs/`（reflog，14 条顶端记录）
- `.git/packed-refs`（`origin/main = 019371e`、`origin/listen1_back_end`）
- 一个 pack（1754 个对象，含 `019371e` 及更早历史）

## 已做的恢复动作

1. **完整备份 `.git`** → `outputs/git-backup-2026-09-14/dot-git/`（1.9MB，含 index、reflog、packed-refs、refs、objects）。
2. 重建 `.git/refs/{heads,tags,remotes}` 目录（`refs/` 目录缺失会让 git 直接判定"不是仓库"）。
3. 把 `refs/heads/main` 指向最后一个**可解析**的提交 `019371e`（= `origin/main`），使仓库恢复可用。
4. 未做任何删除、未做任何提交。

## 现在的状态

`git status` 相对 `019371e` 共 **132 个条目**——这个差异里同时包含：

- `019371e` 之后到 0.19.0 的既有成果（这些改动的内容仍在工作区，只是不再有各自的提交记录）
- 本任务（0.20.0 分词词典配置）的全部改动

## 可选的下一步（需用户决定）

1. **优先找备份**：仓库是否在别处有克隆/同步（另一台机器、云同步、`gk` 工具的历史、`.git/gk/` 提示的某个 Git 前端）。若能找到 `40a1df4` 或 `019371e` 之后的任意一份副本，优先从那里恢复，工作区改动可直接覆盖回去。
2. **接受现实，重建一条提交**：以当前 `019371e` 为基，把工作区这 132 个条目**分两次**提交——先提交「0.15.x→0.19.0 的既有成果」（可用 change-log 与 ADR 复原提交边界），再单独提交本任务的 0.20.0。这样历史丢失但内容完整、且仍能按功能上线。
3. **检查远端**：本环境无 SSH 私钥（`Permission denied (publickey)`），无法确认这些提交是否曾推送。若曾推到某个分支，可从远端取回。

## 教训（应写入仓库规范）

- **不要在 Agent 会话里用会触发 `git gc` 的长复合命令**（`git stash -u`、`git gc`、`git repack` 等）。需要暂存时，用显式文件路径的 `git stash push -- <paths>`，或干脆先 `git add` 到索引再用 `git stash push --staged`（较新版本），并确保命令足够快、不会被超时打断。
- 长命令若必须跑，拆成独立步骤，避免"暂存 → 跑长任务 → 恢复暂存"这种**跨超时窗口**的复合结构。

## 处置结果（同日 12:50-13:00 补记）

按用户决定执行「先与远端同步，再按 change-log/ADR 复原提交边界」：

1. **远端同步**：origin 的 SSH 地址无密钥可用，改走 HTTPS 匿名读取
   `git fetch https://github.com/whitehair-failure/Sakura_Uta.git main`——发现远端 main = `9dde556`（0.18.0），
   **丢失的 13 个提交中有 9 个（c786c1c…9dde556）其实是远端历史的一部分**，fetch 即原样取回真实对象。
2. **剩余 4 个提交（0.18.1 / 0.19.0 / archive / journal）按原边界重建**（plumbing 全程，未改工作区）：
   - 提交信息、作者、时间戳取自 reflog；原 SHA 以 `Rebuilt-From:` trailer 记录在新提交里。
   - **文件内容字节级恢复**：WorkBuddy 的 file-history 快照 + changes-detail hunks 成了外部备份——
     11 个被 0.20.0 改过的文件取「本会话首次编辑前快照」，其中 5 个快照哈希与原索引 SHA 完全一致（密码学级吻合），
     其余 6 个以「快照 + 重放 0.20.0 全部 hunks == 工作区文件」自洽验证；App.vue 的 0.18.1 版本
     由上一会话快照重放 0.19.0 编辑验证得出。
   - **独立佐证**：重建的 0.19.0 提交统计（23 files, +1296/−131）与开发日志记录的原提交统计完全一致。
   - 未参与 0.19.0 及以前提交的文件（25/36）直接取工作区内容（哈希 == 原索引 SHA）。
3. **新提交**：`0.20.0`（本任务全部成果）与本事故文档的 docs 提交接在其后。
4. 预防：已设置 `git config gc.auto 0`；教训一节维持有效。

### 复原后的链条

```
9dde556 (0.18.0，来自远端，真实对象)
└─ 93898c5 feat(renderer): 设置页 UI 重构（0.18.1）          [重建]
   └─ ad4f8e6 feat(tokenize): 分词调试页（ADR-0019）（0.19.0）[重建，23 files +1296/−131 与原提交一致]
      └─ 66f76e3 chore(task): archive 09-14-tokenizer-page   [重建]
         └─ 723bdfc chore: record journal                    [重建]
            └─ 7a94342 feat(desktop): 分词词典配置（ADR-0020）（0.20.0）[新提交]
```
