# VOICEVOX 纯连接化与全风格选择

## Goal

把 VOICEVOX 从「应用托管引擎」改为「纯客户端连接」：只配置端口、用户自行启动官方客户端、列出全部已安装风格；删除 VVM 模型管理、安装路径探测、代启动/进程回收、GPU 开关与 `not_installed` 状态。项目未发布，不写兼容层。

## Requirements

### R1 连接与状态

- 设置只有端口：默认 50021，主机固定 `127.0.0.1`；提供「检测」按钮。
- 状态只有 `online` / `offline`；删除 `not_installed`、`enginePath`、`enginePathSource`、`spawnedByUs`。
- 未连接时提示「请先启动 VOICEVOX」并给官方下载/文档链接；不提供「启动引擎」按钮、不探测安装目录、不 spawn、不 stop、不在退出时停引擎。

### R2 声音

- `GET /speakers` 的全部 styles 都成为可选声音；不再每个角色只取ノーマル。
- 展示名统一 `角色 · 风格`（如 `四国めたん · あまあま`）；`group` = 角色名，用于分组。
- 无历史选择时默认第一个声音；保存的 style id 不存在时回退第一个。
- 声音选择按引擎记忆：设置形状使用 `voiceByEngine`（本任务只有 `voicevox` 槽位）。

### R3 设置与 API

- 设置形状改为父设计中的最终外层：

```ts
interface TtsSettings {
  engineId: 'voicevox';
  speed: number;
  voiceByEngine: Partial<Record<'voicevox', string>>;
  voicevox: { port: number };
}
```

- 删除 `enginePath`、`voiceId`；不读取旧字段、不写迁移。
- `POST /api/settings/tts` patch 支持 `engineId`、`speed`、`voiceByEngine`、`voicevox`；校验 port 为 1–65535 整数，speed 0.5–2.0。
- 新增 `GET /api/tts/engines`（本任务只返回 VOICEVOX 一行 + 状态 + 当前 engineId）；保留 `status` / `voices` / `speak` / `cache/clear`。
- 删除 `engine/start`、`models` 三态/安装/导入/重启/回滚路由与类型。

### R4 UI

- 「语音合成」section：引擎行（名称、状态徽标、单选、齿轮）+ 声音下拉 + 语速 + 清空缓存。
- VOICEVOX 齿轮：端口输入、「检测」、提示「模型与 CPU/GPU 由 VOICEVOX 自身管理」。
- 删除「引擎路径」「启动引擎」「角色模型」整段、模型安装进度、回滚按钮。
- 声音下拉在长列表时提供搜索，按角色分组；不新增第二套 Select 组件。
- 两个朗读入口（词卡单词、分词当前行）与插曲机制不变。

### R5 删除与 CLI

- 删除 `packages/tts` 的 `engine-manager`、`vvm-model-manager`、`vvm-character-map*`、`download`（确认无其他引用）及相关测试/导出。
- 删除 `pick-vvm-model-file` IPC/preload/env.d.ts 与桌面端模型测试。
- CLI：`tts <text> [--port 50021] [--voice <id>] [--speed] [--out]`；删除路径式 `--engine`、`OKASHI_TTS_ENGINE_PATH`、`--enable-mock`。
- 文档：新增 ADR-0058（取代 ADR-0037 决策 5 与三次修订、反转风格固定ノーマル）；更新 CONTEXT.md；写 change-log 0.68.0。

## Out of Scope

- edge-tts、多引擎在线分组、OpenAI 兼容。
- 模型下载/导入/回滚/健康检查。
- CPU/GPU 控制、自动启动、进程归属。
- 自动朗读/自动前进/不被打断/朗读翻译。
- 音高、第二份音量。

## Acceptance Criteria

- [ ] 启动本机 VOICEVOX（默认或任意自定义端口），设置页只填端口即可连接；不填路径、不代启动。
- [ ] 声音下拉包含 `/speakers` 的全部风格，标签为 `角色 · 风格`，可按角色分组并搜索。
- [ ] 选择非ノーマル风格（如 `あまあま`）合成，音色与ノーマル不同；切换风格命中不同缓存文件。
- [ ] 关闭 VOICEVOX 后状态为未连接并给出启动引导；不出现「未安装」。
- [ ] `rg` 检查：产品代码/UI 中不再出现 `vvm`、`enginePath`、`pick-vvm`、`models/install`、`engine/start`、`spawnedByUs`、`not_installed`（历史 ADR/change-log 除外）。
- [ ] CLI `pnpm dev:cli -- tts 食べる --port 50021` 可合成；无路径/mock 参数。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`、`pnpm check:playback-interlude` 全绿。
- [ ] ADR-0058、CONTEXT.md、change-log 0.68.0 完成；旧术语不再出现在产品文档与代码注释。
