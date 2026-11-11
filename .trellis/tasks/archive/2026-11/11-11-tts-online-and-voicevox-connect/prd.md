# TTS 引擎扩展：在线合成与 VOICEVOX 连接化

## Goal

为 SakuraUta 增加零安装的在线语音合成（edge-tts），并把 VOICEVOX 从「应用托管引擎」改为「纯客户端连接」：只填端口、启动 VOICEVOX 即用、列出全部已安装风格；删除 VVM 模型管理与代启动。项目尚未发布，不存在旧用户，本次直接替换旧字段与旧实现，不写兼容层。

## Background

- 当前 TTS 只有 VOICEVOX 一个引擎，且要求用户填写安装路径；应用负责代启动、进程回收、VVM 模型下载/导入/回滚/健康检查。这套复杂度来自 ADR-0037 决策 5，已经产生过模型/core 版本错配导致 `/speakers` 500 的实机事故。
- 官方 VOICEVOX 客户端本身就带模型管理与 CPU/GPU 设置；正常用户安装官方软件后即可在应用内添加角色。SakuraUta 再维护一套模型管理属于重复建设。
- LunaTranslator 的 VOICEVOX 接入只配置端口，引擎启动后通过 `/speakers` 自动获得全部角色与风格。本任务按这个形态收敛。
- 在线 TTS 是本次的首要用户价值：新用户不安装任何第三方软件也能听发音。当前网络实测 edge-tts voices 端点可达；OpenAI/Google 直连不可达。

## Requirements

### R1 在线引擎（edge-tts）

- 接入 edge-tts 作为首个在线引擎：免安装、免 key、日语可用；新装默认选择它。
- 引擎列表标注「在线」；edge-tts 标注「实验性」，失败时给出可操作错误，不静默切换声音或引擎。
- 音色列表来自端点返回的日语声音；默认第一个（端点顺序，2026-11-11 实测为 Keita/Nanami）。
- 输出 MP3；沿用磁盘缓存；语速映射到 edge 的 rate 百分比。
- 本期不引入音量/音高合成参数；音量继续走全局输出与音量补偿。

### R2 VOICEVOX 纯连接化

- 配置只有端口（默认 50021），主机固定 `127.0.0.1`；提供「检测」按钮。
- 删除安装路径、代启动、进程归属/回收、`before-quit` 停引擎、GPU 开关、VVM 模型管理、`not_installed` 状态。
- 引擎状态只有「已连接 / 未连接」；未连接时提示用户先启动 VOICEVOX，并给官方链接。
- `/speakers` 全部风格都列出，标签为 `角色 · 风格`；不再固定ノーマル。无历史选择时默认第一个；保存的选择失效时回退第一个。
- 缓存键继续使用 `styleId`；引擎版本变化使缓存失效。

### R3 多引擎选择

- 引擎分组为「本地 / 在线」；同一时刻只有一个当前引擎（单选），不做多引擎并行、不做「语音指定」。
- 每个引擎独立记住最近选择的声音；切换引擎不丢另一个引擎的选择。
- 设置页按引擎行展示：名称、状态、当前选中、齿轮（引擎配置）；不做 Luna 式启停开关。
- 语音合成仍只有两个手动入口（词卡单词、分词当前行整句）；本期不做自动朗读、不被打断、自动前进、朗读原文/翻译等行为。

### R4 工程约束

- `packages/*` 必须 Node 独立可导入、可单测，不得依赖 Electron/Renderer/UI。
- 不新增无 ADR 依据的抽象；本次由 ADR-0058 记录「连接化 + 在线引擎」的决策。
- 不内置引擎或模型；不代用户管理 VOICEVOX 安装。
- 项目未发布：不写旧字段迁移、不保留旧 API/旧类型、不保留死代码。
- 文档：ADR-0058、CONTEXT.md 术语更新、change-log 0.68.0。

## Out of Scope

- 自动朗读/连续朗读/自动前进/不被打断/朗读翻译。
- 音高、第二份音量、SSML 风格选择。
- OpenAI 兼容、Azure、Google Cloud、火山正式 API 等 BYOK 引擎，以及 AivisSpeech/GPT-SoVITS/vits-simple-api 等本地引擎（可作为后续独立任务）。
- Windows SAPI、A.I.VOICE、VoiceRoid、Tolk、BCUT、Google 翻译端点。
- 引擎自动更新、模型下载、CPU/GPU 控制。

## Task Map

| 子任务 | 目录 | 交付 | 顺序 |
| --- | --- | --- | --- |
| A | `11-11-voicevox-connect-only` | VOICEVOX 纯连接化、全风格、删除 VVM/路径/代启动/GPU、设置与 CLI、ADR/术语 | 先 |
| B | `11-11-multi-engine-edge-tts` | 多引擎框架、edge-tts 在线、默认 edge、MP3 缓存、统一 UI/API | 后，依赖 A 的骨架 |
| C（未创建） | — | OpenAI 兼容 / BYOK | 可选，后续 |

## Cross-child Acceptance

- [ ] A 完成后，启动本机 VOICEVOX（任意端口）即可连接、列出全部风格并合成；不填安装路径、不代启动。
- [ ] A 完成后，代码库中不再存在 VVM/模型下载/安装路径/代启动/`not_installed` 的产品路径与测试。
- [ ] B 完成后，全新设置启动应用即可用 edge-tts 合成日语，无需安装任何本地软件；MP3 可播放且缓存命中。
- [ ] B 完成后，VOICEVOX 与 edge 可切换，各自记住声音；切换不丢配置。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 全绿。
- [ ] ADR-0058、CONTEXT.md、change-log 0.68.0 已更新；旧术语不再出现在产品文档与代码注释中。
- [ ] 桌面端实机：连接 VOICEVOX、选择非ノーマル风格、合成；edge 合成单词/整句、缓存、断网错误。
