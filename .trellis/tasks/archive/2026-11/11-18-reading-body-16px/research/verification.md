# 验证证据 — 阅读正文 16px / 段落解析基线

日期：2026-11-19
环境：Windows，Electron dev 实例（`http://127.0.0.1:5173`），`devicePixelRatio = 1.25`，视口 `1536 × 824`。

## 实机 computed style

| 阅读面 | 实测 font-size | 实测 line-height |
| --- | --- | --- |
| 段落详情原文 | 16px | 26px |
| 段落详情「整段意思」 | 16px | 26px |
| 语法解释 / 释义 / 备注 / 补充信息 | 16px | 26px |
| 搜索命中歌词 | 16px | 26px |
| Anki 选句歌词 | 16px | 26px |
| 歌词元信息纯文本回退 | 16px | 26px |
| 歌词元信息分词词块 | 16px | 26px |
| 词典 sandboxed body | 16px | 26.4px（1.65） |

辅助层保持：Anki 译文 12px / 20px、歌词元信息译文与罗马音 14px / 24px、搜索命中时间 12px、歌曲标题 14px。

## 基线 / 稳定性

- 原文首行与「整段意思」首行：`baselineDelta = 0`，`topDelta = 0`。
- 当前句状态列与原文基线：`cueDelta = 0`。
- 当前句出现前后：所有原文行 `dx = 0`、`dw = 0`、`dh = 0`、`dTop = 0`。
- 原文行高恒为 26px；状态列恒为 56px 宽、16px 高；状态格未溢出（`cueOverflow = -3.6 ~ -6.8px`）。

## 截图

- `.trellis/tasks/11-18-reading-body-16px/research/grammar-detail-125.png`
- 截图为真实窗口 125% 设备像素比下的 1:1 输出；原文、整段意思与语法解释均为 16px，边缘清晰。

## 命令

| 命令 | 结果 |
| --- | --- |
| `pnpm --filter @okashi/desktop build` | exit 0 |
| `pnpm check:renderer`（串行等价：`--test-concurrency=1`） | 576 tests / 575 pass / 1 skip / 0 fail |
| `pnpm --filter @okashi/dictionary test` | 16 / 16 pass |
| `pnpm typecheck` | 全部 workspace 通过 |
| `pnpm test`（串行等价：`--workspace-concurrency=1`） | exit 0，全部包通过 |
| `pnpm check:architecture` | 12 / 12 pass，全部 `violations=0 exemptions=0` |
| ESLint / Prettier（改动文件） | pass |
| renderer console（reload 后采样 6s） | 0 exception / 0 console.error |

## 环境说明

直接运行 `pnpm check:renderer` / `pnpm test` 时，本机并行测试因约 118 个常驻 node 进程、约 3.1GB 占用触发 OOM（`Committing semi space failed` / heap 溢出），不是断言失败。使用同一脚本的串行等价参数后全部通过；CI / 空闲环境应能直接通过原命令。

## 未改动项

以下 15px 均判断为标签、控件或标题层，不属于「阅读正文」，本次保持：

- `LyricsDisplayPanel.vue` 的 TIME HUD 时间码
- `NeteaseAccountPanel.vue` 的扫码单行提示
- `SearchInputHistoryPanel.vue` 的搜索输入框
- 三个 `DialogTitle`（删除词典 / 分词词典 / 删除 WebDAV）
- `TokenPillFlow` 的注音与词性徽标（10px）

## 追加修复复测（2026-11-19）

### 长歌词换行可辨识

样本：`Michael Jackson - Man In The Mirror` 第 11 段，
`You got to you got to not let yourself brother oh`（`l_d194566424f0baea`）。

- `text-indent: -16px`，`padding-inline-start: 16px`，`display: block`。
- 首行左缘 `823.2px`，续行左缘 `839.2px`，续行缩进 `16px`。
- 行盒 `26px`；同一 `li` 两行高度 `52px`；下一条歌词顶部距 `60px`（52 + 8px 组间距）。
- 截图：`research/grammar-wrap-indent-125.png`。

### 无读音词块不得上浮

样本：`Leo_need - ステラ` 当前句 `Leo/need、初音ミク - ステラ`。

紧凑词卡（`TokenizationPanel.vue`）：

| 词块 | 读音 | 词形顶部 | 读音槽高 | 词性顶部 | 卡片高 |
| --- | --- | --- | --- | --- | --- |
| Leo | 空 | 174.4px | 16px | 202.4px | 101.8px |
| need | にーど | 174.4px | 16px | 202.4px | 101.8px |
| 初音ミク | はつねみく | 174.4px | 16px | 202.4px | 101.8px |

词块流（`TokenPillFlow.vue`）：`Leo` 与 `need` 的读音槽高均 `12.5px`、词形顶部均 `395.4px`，差 `0`。

截图：`research/token-reading-slot-125.png`。

### 修正：读音槽按展示行判定

上一版把读音槽做成全局恒定占位，英语行也强制留白。现改为：整行有读音才保留槽位；整行无读音完全收起。

- 英语 `Man In The Mirror` 当前行（`That / 's / why / I / want / you / to / know`）：
  8 张紧凑卡，读音槽数量 **0**；卡片顶部 `143.6px`、词形顶部 `156.4px`，差值 `12.8px`
  就是卡片 `padding-top: 12px`，没有额外空槽。
- 英语词块流同一行：9 个词块，读音槽数量 **0**。
- 日语 `Leo_need - ステラ`（`Leo / need / 初音ミク / ステラ`）：4 张卡，读音槽 **4** 个；
  `Leo` / `need` / `初音ミク` 词形顶部均 `174.4px`，`Leo` 与 `need` 差 `0`。

截图：`research/english-token-no-reading-gap-125.png`。

### 修正：英语行卡片按内容高度紧凑

上一版收起了读音槽，但仍保留 `min-h-[96px]` + `mt-auto`，导致英语词形与词性之间出现大空隙。
现改为：只有 `hasAnyReading` 的行保留 96px 与底部对齐；整行无读音时按内容高度排列，词性以
`mt-2`（8px）紧跟词形。

- 英语 `Man In The Mirror`：8 张卡，读音槽 0，`min-height: auto`，实际卡片高度 **85.8px**；
  词形顶部 `156.4px`、词形底部 `184.4px`、词性顶部 `197.6px`，词形到词性 **13.2px**
  （8px 结构间距 + 5.2px 字体行盒 descender）。
- 日语 `Leo_need - ステラ`：4 张卡，读音槽 4，`min-height: 96px`，实际高度 **101.8px**；
  `Leo` / `need` / `初音ミク` 词形顶部均 `174.4px`，差 **0**。

截图：`research/english-token-compact-125.png`。
