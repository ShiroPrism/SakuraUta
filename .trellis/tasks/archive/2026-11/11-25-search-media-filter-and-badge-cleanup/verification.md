# 验证记录

日期：2026-11-25

## 已完成

| 检查 | 结果 |
| --- | --- |
| `pnpm typecheck` | 通过（core / tts / dictionary / lyric-parser / music-import / nlp / search / indexer / cli / desktop） |
| `pnpm test` | 通过（core 91 / tts 34 / dictionary 16 / lyric-parser 64 / music-import 168 / nlp 136 / search 54 / indexer 133；cli 无测试） |
| `pnpm check:renderer` | 634 tests / 633 pass / 1 skip |
| `pnpm --filter @okashi/search test` | 54 pass（含新增 `media-filter.test.ts`） |
| `pnpm check:search-recall` | 3 pass |
| `pnpm check:architecture` | 12 pass，无豁免 |
| `pnpm --filter @okashi/desktop build` | 通过（0.81.0） |
| `pnpm lint` | 通过 |
| `pnpm format:check` | 通过 |
| `git diff --check` | 通过 |
| `pnpm dev:cli -- search 食べる` | 通过，输出同时包含音频、视频与远程命中 |

焦点回焦修复后复跑：`pnpm check:renderer` 634 / 633 pass / 1 skip、`pnpm typecheck`、`pnpm lint`、`pnpm format:check`、`pnpm --filter @okashi/desktop build` 全绿。

## 0.81.0 Electron 实机回归

已关闭旧 0.80.6 实例，重启 `pnpm dev:desktop`，确认 User-Agent 为 `@okashi/desktop/0.81.0`、API `127.0.0.1:3001`、CDP `127.0.0.1:9222`。

| 回归项 | 结果 |
| --- | --- |
| 下拉位置 / 尺寸 / 文案 | 28px 高、11px 字；触发器「全部媒体」，菜单「全部 / 音频 / 视频」，选中勾号正确 |
| `食べる` 全部 | 200 / 221，视频与音频徽标混排 |
| `食べる` 仅视频 / 仅音频 | 徽标分别只剩「视频」/「音频」，结果只含对应媒体 |
| 筛选零结果 | `zzzzzz` + 仅视频显示「当前仅搜索视频，没有找到结果。」+「搜索全部媒体」；清筛选后回到通用空态并出现「切换到原文搜索」 |
| 切模式自动重搜 | 筛选保持「仅视频」；实测请求 `mode=raw&media=video` 与 `mode=vocabulary&media=video` |
| 切筛选自动重搜 | 切「仅音频」请求 `media=audio`；恢复「全部」请求不带 `media` |
| 分页 | `食べる` 全部 cursor=98；`の` 仅视频 10531 条，239 → 483，请求 `cursor=2&media=video` |
| 总数一致性 | `の` 全部 31422 = 仅音频 20891 + 仅视频 10531 |
| 入队播放队列 | 来源显示「搜索结果 · の · 仅视频」；视频正常起播 |
| 底栏 / 全屏徽标 | 底栏无 `media-kind-badge`；全屏标题栏徽标「视频」；唯一 `<video>` 正常，暂停 / 关闭可用 |
| 键盘 | Enter 打开；方向键 / Home / End 移动；Enter 选择；Escape 关闭且焦点回触发器 |
| 空输入 + 切筛选 | 清结果并回到「输入关键词开始搜索」，不发请求 |
| 暗色主题 | 输入、下拉、底栏文字 / 背景对比正常 |
| 窄窗口 | 最小窗口 1215×809 下模式说明与下拉同排，右边界无溢出 |

截图证据（任务目录，未提交）：`screenshot.png`、`screenshot-open.png`、`screenshot-dark.png`。

关闭并重启后复检：`@okashi/desktop/0.81.0`，搜索页 idle、筛选「全部媒体」、输入为空、底栏「未开始播放」且无媒体徽标。

## 工作区注意事项

- `apps/desktop/src/renderer/composables/useNowPlaying.ts` 在任务开始前已是 dirty 状态，本次未触碰、未回滚。
- 未 commit、未建分支、未归档任务。
