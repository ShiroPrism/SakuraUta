# VALIDATION-EVIDENCE — 多选歌词与听本段播放终点

日期：2026-11-12
任务：`.trellis/tasks/11-12-shadowing-multi-select-and-block-preview-end`

## 根因证据

- 多选断续：`LyricsMetadataPanel.getEntryEndTime` 返回 `next.time - 0.2`，`buildSelectedSegments` 逐句构造段；`useShadowReading.mergeConsecutiveSegments` 要求 `|end − next.start| < 0.005`，0.2s 间隙使其永不合并，每句重新 seek + play。
- 听本段切末行：真实 sidecar 夹具 `tests/fixtures/lyrics-grammar/ja-cross-line/sidecar.json`：`b_sentence` block `1000→7000`，末行 `timeMs=7000`；`b_memory` `5000→5000` 单行块。make-skills `lyrics-grammar-sidecar` 的 draft-contract 示例与 selftest 同为「endTimeMs = 末行开始时间」。

## 自动化验证

| 命令 | 结果 |
| --- | --- |
| `pnpm check:renderer` | 447 tests / 446 pass / 1 skip（Windows 符号链接用例）/ 0 fail |
| `pnpm check:playback-interlude` | 20/20 |
| `pnpm check:lyrics-grammar` | 17/17 |
| `pnpm --filter @okashi/desktop typecheck` | 通过 |
| `pnpm check:architecture` | 12/12，8 道门禁 `violations=0 exemptions=0` |
| `pnpm --filter @okashi/desktop build` | 通过（main / preload / renderer） |
| `prettier --check` / `eslint`（改动文件） | 通过 |

新增/更新用例：

- `apps/desktop/tests/lyric-selection-segments.test.mjs`：连续合并、非连续分段、末段 null、乱序下标、空选择；多选开启才加 `cursor-pointer` 的静态断言。
- `apps/desktop/tests/shadow-reading.test.mjs` B-10b：连续段合并后只 `play()` 一次，越过中间句边界不重新 seek/play。
- `apps/desktop/tests/grammar-panel.test.mjs`：末行补全为「下一行 − 0.2s」、单行块可试听、显式长终点保留、字幕自带 end 优先、全曲末行走 5s 兜底、反向块带上下文仍禁用；行级区间（首行/末行/未知行/越界行/无效块）；行级 `@play-line`、`lastPreviewedLineId` 同 key 先停后起与调用点静态断言。

## 实机验证（dev 实例，Clover wish / 第 7 段，Playwright Electron MCP）

- R5：多选开启后行容器 computed `cursor: pointer`、70 个复选框出现；关闭后恢复 `auto`、复选框消失。
- R7：全屏播放面板「歌词元信息」中唯一 `data-current-entry="true"` 的行带 brand-subtle 底、brand-muted 边、`aria-current="true"` 与 Volume2「当前句」；播放推进后高亮移动到后续行；多选勾选其他行时当前行徽标/复选框共存；搜索页不传 `currentLineTime`（静态断言）。
- R6：学习块原文行 span 为 `role=button` / `tabindex=0` / `cursor:pointer`；元数据块原文行保持 `auto`、无 role/tabindex、无「听本段」。
- 点击第二行起播：头部「试听中 / 停止试听」，主 `<audio>` 暂停，当前句从点击行推进；播放中点击同段另一行仍为「试听中」并切到新行。
- 拖选原文行文本后触发 click：头部保持「听本段」，不进入试听；清除选区后同一点击正常起播。
- 再次点击正在试听的同一行：停止并回到「当前段 / 听本段」，主音频保持暂停。
- 点击末行「神様も知らない Clover wish」（147.07s）播放至本段可听结束（下一行 172.27s − 0.2s ≈ 172.07s）后自停，证明不再在末行开始处切断。
- 观察到的既有表现：停止试听后，详情当前句在主播放暂停且位于本段内时回落到主播放行；「听本段」停止后同样如此，非本次行级入口引入。

## 已知边界

- 整段末行是全曲最后一行时按 5s 兜底；若音频早于该终点结束，`useShadowReading` 没有 `ended` 处理，会保持试听态直到手动停止（与既有单句末行兜底同源，本次未改）。

## 附带修复

- `tests/check-playback-interlude.mjs` 制卡 payload 期望补 `pos`：HEAD（b6bd260）已让 `useWordDetailPopup` 透传词性，测试期望未同步，门禁在本次改动前已红。
