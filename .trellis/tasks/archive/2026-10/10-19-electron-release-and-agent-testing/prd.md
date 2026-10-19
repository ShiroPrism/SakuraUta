# 梳理 Electron 打包发布与 Agent 测试流程

## Goal

先验证**当前阶段的项目原样**能否通过现有打包链路生成可独立运行的 Windows 产物，并定位、修复阻塞打包态运行的问题。首次启动向导、多语言与未实现的产品配置不属于本次范围，等后续实现后再做完整首启测试。

本次要回答的是：

- `pnpm package:desktop` 能否在当前源码上真正产出可用产物；
- 产物脱离仓库目录后能否启动；
- 打包态主进程、API、renderer、preload、worker 是否完整；
- 当前已有设置页能否完成曲库配置并触发索引；
- 哪些故障属于打包链路问题，哪些只是尚未实现的首启功能。

## Background

仓库当前已经有 `electron-builder`、`pnpm package:desktop` 与 Windows NSIS 配置，但发布链路仍是开发机手工脚本，且没有正式发布过。已确认的现状事实：

- `apps/desktop/package.json` 配置 NSIS x64、`signAndEditExecutable: false`、`asar: true`，`extraResources` 会把整个仓库 `data/` 复制进安装包。
- `apps/desktop/package-win.mjs` 先用 `pnpm deploy --prod` 生成 `.deploy-app`，再调用 `electron-builder --win nsis`。
- `release/` 中现存 `okashi-0.1.0-setup-x64.exe`，与当前 desktop `0.13.0` / root `0.9.3` 均已不一致，说明现有产物是旧链路残留，不能作为当前可发布证据。
- `.github/workflows/ci.yml` 只做 build/typecheck/test，不做安装包构建，也不上传产物。
- 主进程仅在 `!app.isPackaged` 时开启 CDP；现有 Agent/CDP 脚本默认针对 dev 实例 9222，未覆盖已安装包或未安装的 unpacked 产物。
- 打包态的 workspace 根、词典、静态资源、用户数据库仍依赖 `process.cwd()` 上溯 `pnpm-workspace.yaml` 或 `OKASHI_APP_ROOT`；这是发布前必须验证/收敛的高风险点。
- 当前工作区 `data/` 约 3.9GB，其中包含本地库、词典与缓存；把整个目录塞安装包会造成体积、隐私与升级语义问题，需要单独决策。

## Requirements

### R0. 本次测试边界

- 只验证当前已经实现的功能链路，不新增首启向导。
- 不要求空数据首次启动自动跳转设置页；该行为属于后续引导任务。
- 不要求补齐多语言、释义词典在线下载或其他未实现功能。
- 若应用在空数据下进入搜索页并显示空态，只要不崩溃、可手动进入设置页完成配置，就视为本次测试通过。

### R1. 本机可复现的发布链路

- 一条明确命令能从干净构建开始生成 Windows x64 产物，并输出到固定目录。
- 同一版本号在 UI 关于信息、可执行文件元数据、安装包文件名中保持一致；不得再出现 `package.json`、`.deploy-app`、`release/` 三者版本分叉。
- 发布前质量门禁至少包含：`pnpm build`、`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:renderer`、desktop build。
- 产物构建后必须有自动化结构断言（关键文件、worker 入口、preload、renderer、必要资源存在）。

### R2. Windows 分发形态

- 必须提供可安装的 NSIS `.exe`。
- 必须提供无需安装的便携/压缩形态，便于 Agent、快速试用与排障；优先 `zip`（解压后直接运行），如需要另加 `portable` 单文件则作为可选项。
- 两种形态都使用同一份构建产物，不允许出现第二套运行实现。
- 首次启动时的数据目录、词典目录、设置文件与用户曲库路径行为必须明确且可迁移。

### R3. 发布内容边界

- 不得把开发机个人曲库路径、网易云会话、索引库、缓存和未授权词典资产默认打进公开安装包。
- 必须区分「程序内置静态资源」与「首次启动下载/用户自备资产」。
- 若发行包需要内置某些词典/释义库，需明确授权与体积，并提供署名。

### R4. Agent 可执行测试

- Agent 必须能对 dev 构建与打包产物分别执行可重复的冒烟测试。
- 至少覆盖：进程能启动、API 就绪、核心页面渲染、控制台无 error、`window.okashi` 存在、基本搜索/播放链路。
- 对安装包至少验证：安装/静默安装、启动、数据目录落地、卸载/清理行为；对 zip 至少验证：解压即启动。
- 测试必须使用隔离的临时 userData / 临时数据根，不得污染真实曲库或真实索引库；测试结束应有清理与进程回收。
- 若打包态不开放 CDP，需要提供受控、默认关闭的测试入口，或改用 Playwright Electron 启动未安装的 unpacked 目录；安全边界需在设计中明确。

### R7. 仅修复打包阻塞

- 先跑现有打包链路，记录第一个真实失败点。
- 只修复导致“产物无法启动 / 资源缺失 / 路径失效 / worker 不可用 / 基础页面打不开”的问题。
- 不顺手补首启向导、不顺手重构设置页、不顺手实现新功能。
- 若打包产物可启动但某功能因尚未实现而不可用，记录为已知缺口，不计为本次 bug。

### R5. 跨平台发布边界

- 文档必须明确：Windows 上可以/不可以产出哪些平台产物；macOS 的签名/公证、Linux 的包格式必须在原生 runner 上完成。
- 给出 GitHub Actions 的推荐矩阵与最低可行方案（先 Windows，再补 macOS/Linux）。
- 明确当前应用对 macOS/Linux 的真实兼容性风险（原生模块、路径、`ffmpeg`、VOICEVOX、窗口行为），不得把「electron-builder 能构建」等同于「产品可用」。

### R6. 发布与更新策略

- 明确首版是否只做 GitHub Releases 手工发布，还是加入自动更新。
- 若加入自动更新，必须同时设计签名、版本来源、回滚与失败提示；不允许无签名自动更新。
- 发布 checklist 需要包含版本号、change-log、构建、产物校验、签名、上传、安装验证、回滚方式。

## Acceptance Criteria

- [x] AC1 `pnpm package:desktop` 在当前源码上实际执行，输出完整的成功日志或首个可复现失败点。
- [x] AC2 产物中存在 `out/main/main.js`、两个 worker、`preload.cjs`、renderer 入口与必要静态资源。
- [x] AC3 在隔离测试工作区中启动打包产物，`/api/info` 返回 `mode: packaged`。
- [x] AC4 主窗口能打开，八个顶层页面能加载，控制台无未处理 error。
- [x] AC5 使用测试曲库夹具，通过现有设置页完成目录保存与重建，重建后可搜索并播放。
- [x] AC6 分词词典缺失/存在两种情况有可观察行为，不出现打包路径错误。
- [x] AC7 关闭应用后主进程、worker、VOICEVOX（如启动过）与端口均无残留。
- [x] AC8 现有 `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:renderer` 保持通过。
- [x] AC9 若修复了打包阻塞，记录修改点与验证证据；未修复项明确列出原因。

## Out of Scope

- 首次启动向导、多语言、推荐目录、引导完成状态。
- 释义词典在线下载或目录服务。
- macOS/Linux 实机验证与正式发布。
- 代码签名、自动更新、GitHub Release 自动化。
- 为公开分发收窄 `extraResources`（除非它直接阻塞本次独立运行验证）。
- 修复与打包无关的未实现功能。

## Proposed Decisions

- **测试对象**：当前源码原样打出的 Windows unpacked/NSIS 产物。
- **测试数据**：使用临时工作区与自造/复制的最小夹具，不污染真实曲库。
- **修复范围**：只修打包态真实阻塞；首启引导与未实现功能不进入本次改动。
- **验证顺序**：先原样打包找失败点，再逐项修复，最后重新打包复测。
- **后续**：引导页实现后另做“空数据首次安装”完整验收。
