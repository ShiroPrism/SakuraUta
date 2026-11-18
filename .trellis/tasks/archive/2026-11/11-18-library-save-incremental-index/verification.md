# 验证报告

- Task: `.trellis/tasks/11-18-library-save-incremental-index`
- 日期：2026-11-18
- 范围：设置页目录保存改走增量索引、词典页底部重建入口、状态/并发契约、文档与回归

## 已执行

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm typecheck` | PASS | `Scope: 10 of 11 workspace projects`；各包与 `apps/desktop` 均 Done |
| 新增 / 更新的设置与词典测试 | PASS | 43/43（settings / dictionary guard / handler / index maintenance / library-roots；含保存条单一状态与词典 footer 层级） |
| 按钮表面层级测试 | PASS | `button-surface-contrast`：quiet 可见表面、行文字动作不退回 ghost、工具栏 / 图标动作保持 ghost |
| 全局任务 toast 测试 | PASS | `rebuild-banner`：顶部居中 / 420px / surface-2 / Popover Lift / 无 blur / 无旧 alias |
| 完整 renderer 测试 | PASS | 570 passed / 1 skipped / 0 failed（571 tests；`--test-concurrency=1`，含紧凑 toast 与按钮层级修复） |
| `@okashi/indexer` 测试 | PASS | 122/122 |
| `pnpm check:architecture` | PASS | 8 个 gate 全部 `violations=0` |
| `pnpm --filter @okashi/desktop build` | PASS | main / preload / renderer 构建成功 |
| `pnpm check:library-roots` | PASS | 9/9 |
| `pnpm check:subtitle-pairing` | PASS | `allPass: true` |
| ESLint（排除预存 `.trellis/.backup-*`） | PASS | `pnpm exec eslint . --ignore-pattern ".trellis/.backup-*"` 无输出 |
| 曲库版本测试 | PASS | `node tsx --tsconfig apps/desktop/tsconfig.json apps/desktop/tests/corpus-revision.test.mts`，全部断言通过 |
| 格式 / 空白 | PASS | `git diff --check` 无错误；changed files `prettier --check` 通过 |

## 未执行 / BLOCKED

- 打包产物验收（增量、显式重建、取消后立即重试）：未执行 `pnpm package:desktop`。
- 真实 Electron + CDP UI 手工验收：未启动产品运行环境；设置页 / 词典页的交互由组件与 composable 测试覆盖。
- 规范命令 `pnpm check:corpus-revision` 在当前仓库根会因 `@shared/*` 路径别名缺少 `--tsconfig` 而失败（预存脚本问题）；使用显式 `--tsconfig apps/desktop/tsconfig.json` 后测试通过。

## 关键行为锚点

- 目录保存请求返回 `mode: index` 时启动增量索引；返回 `deferred-rebuild` 时只保存路径并挂起索引。
- 词典 `desired !== effective` 时 `triggerAutoIndexNow` 在置位 `autoIndexInProgress` 之前退出。
- 重建只有完整成功（含 effective 回填、服务重载、watcher 重启）才消费 `autoIndexPending`。
- 索引运行中允许保存并合并排队；重建运行中 library 保存返回 409。
- 媒体库页只有一个「保存并索引」；全量重建只在词典页底部 footer / 待重建横幅的上下文动作。
- 设置 / 列表行常规文字动作使用 `quiet`（surface-2 无边框表面），`secondary` 用于选择 / footer / 明确次级动作；`ghost` 仅保留给工具栏、面包屑、图标按钮与菜单。
- 扫描根保存发 `library-roots`（`impact: view`）事件，刷新歌曲列表 / 文件夹树但不推进 catalog / token 版本。
- 词典选用在 `index` / 重建中返回 409；后台富化 / 回填不阻塞切换。

## 残余风险

- 真实桌面 UI 与打包态未验收；发布前需按 `project-verify/references/desktop-index.md` 补跑。
- 理论上仍存在极小窗口：两个并发 HTTP 请求（保存 / 重建、保存 / 词典切换）在 handler 预检与异步 settings 写入之间交错；正常桌面 UI 路径已通过禁用与轮询消除。
- 本任务仍保持全根扫描；根级增量（只扫新增根）明确不做。
