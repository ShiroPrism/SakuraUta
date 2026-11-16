# 设置页分区导航重构 — 验证报告

- Task: `.trellis/tasks/11-16-settings-section-navigation`
- Domains: desktop-shell, desktop-smoke, ui-components, renderer
- Final version: `0.73.0`

| # | 检查项 | 结果 | 证据 |
| --- | --- | --- | --- |
| 1 | `pnpm --filter @okashi/desktop build` | PASS | exit 0；renderer/main/preload 均构建成功 |
| 2 | `pnpm check:renderer` | PASS | 492 tests / 491 pass / 1 skipped / 0 fail |
| 3 | `pnpm check:architecture` | PASS | 12/12；全部门禁 `violations=0` |
| 4 | `pnpm check:app-shell -- --cdp` | PASS | 15/15；七页导航、`window.okashi`、控制台零 error |
| 5 | `pnpm check:theme-tokens` | PASS | 4/4 |
| 6 | `pnpm typecheck` | PASS | `Scope: 10 of 11 workspace projects`，全部完成 |
| 7 | Scoped ESLint / Prettier | PASS | 本次改动文件无 lint / 格式问题 |
| 8 | 宽屏布局 | PASS | 设置视图 5 个分区；仅 1 个 `[data-settings-section-scroll]`；导航宽 184px 且位于内容右侧 |
| 9 | 分区切换与状态 | PASS | 五项依次切换成功；活动项 `aria-current=true`；媒体库未保存草稿 4→3 后切分区仍为 3 |
| 10 | 分区滚动恢复 | PASS | 媒体库 scrollTop 180 → 切词典/语音/Anki/通用 → 回媒体库仍为 180 |
| 11 | 顶层视图往返 | PASS | 设置（媒体库，scrollTop 180）→ 搜词 → 设置：活动分区仍为媒体库，scrollTop 仍为 180 |
| 12 | 未保存圆点 | PASS | 删除音频目录后圆点出现，按钮名变为「媒体库，有未保存修改」；reload 后圆点消失、目录恢复 4 个 |
| 13 | 窄容器 900×700 | PASS | navWidth=48、label `display:none`、按钮 38.4×40px、无横向溢出、导航仍在右侧 |
| 14 | 亮暗主题 | PASS | light/dark 的 `html` 与 app root 同步；导航文字/标题颜色可读；恢复用户初始 light |
| 15 | 键盘 | PASS | Tab 从内容进入导航；Tab/Shift+Tab 顺序正确；Enter 切换「通用 → 媒体库」；焦点可见 |
| 16 | 搜索 / 播放 / 歌词 | PASS | `可愛い` 返回命中；点命中行触发 `/api/audio-file` Range 请求 206；右栏歌词出现「命中」标记；零 console error |
| 17 | 全仓 `pnpm lint` | BLOCKED | 既有 `.trellis/.backup-*` / `.trae` 工具文件 2236 个错误；本次改动文件 scoped ESLint 通过 |
| 18 | 宽屏光学居中 | PASS | 1536px 窗口：侧栏展开/收起时内容中心均为 774px；导航高 233.6px、垂直中心偏差 <0.001px；无横向溢出 |
| 19 | 侧栏开合同步动画 | PASS | 受控 Chromium/Vite 页面连续 8 次开合：内容中心 773.9875–774（spread 0.0125px），侧栏 71–220px，`transform` 出现 70 个连续中间值，无瞬移 |

## 说明

- 修复过程中发现并解决了一个实机缺陷：分区滚动容器嵌在子组件时，其 KeepAlive 激活钩子不可靠；
  现由 `SettingsView` 集中管理位置，并用 `onBeforeRouteLeave` 在 DOM 隐藏前保存。
- 临时验证脚本已删除；截图保留在已忽略的 `.tmp/`，不进入提交。
- 尚未执行 `git commit`；等待用户明确授权。
