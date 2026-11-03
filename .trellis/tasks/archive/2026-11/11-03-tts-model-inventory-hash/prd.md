# 修复设置页 TTS 模型盘点哈希导致的主进程卡顿

## Goal

打开设置页 / 滚动设置页时不再出现 10 秒级的窗口卡顿：`/api/tts/models` 的清单盘点只按文件名判断模型状态，不再读取并哈希本地 `.vvm` 文件内容。

## 背景（2026-11-03 实测）

- 用户报告「设置页面滚动时有莫名其妙的卡顿，感觉是语音合成那一项」。
- 根因链路：`TtsSettingsPanel` 挂载 → `useTtsEngine.loadAll()` → `GET /api/tts/models` → `getModelsSnapshot()` → `VvmModelManager.listInstalledModels()` 对每个已装 `.vvm` 逐个 `sha256File()`（`for await` + 同步 `hash.update`，跑在 Electron 主进程事件循环上）。
- 实测数据（本机）：本地已装 26 个模型共 1.65 GB；冷缓存 `/api/tts/models` 耗时 13–15s，期间主进程持续占用 1.0–1.5 核；同窗口口 `/api/tts/status` 延迟 p95 1097ms / max 1407ms（平时 ~20ms）。主进程被占死会拖慢窗口输入/滚轮分发，表现为滚动卡顿，十几秒后自愈。
- 缓存 TTL 只有 30s（`MODELS_CACHE_TTL_MS`），因此几乎每次重新进入设置页都会重复整轮哈希。
- `installedSha256` 在包内注释里已注明「仅供排查，不参与状态判定」，渲染层也没有任何使用；模型三态只按文件名比对。

## 需求

- R1 设置页模型清单路径（`getModelsSnapshot`）不得读取 `.vvm` 文件内容、不得计算 sha256；只获取文件名清单。
- R2 模型三态判定（installed / missing / unknown_local）与现有口径完全一致：只按文件名，只补缺不覆盖。
- R3 下载安装 / 本地导入流程里的 sha256 校验保持不变（下载管线自身计算，不依赖清单盘点）。
- R4 `/api/tts/models` 响应形状不变；`installedSha256` 字段保留，值恒为 `null`（UI 未使用，含义为「未知/未探测」）。
- R5 不做 UI / 布局 / 交互改动；不改 models 快照 TTL、不改引擎状态轮询策略、不新增缓存层。
- R6 文件名盘点规则（只认 `.vvm`、目录不存在视为空）仍由 `@okashi/tts` 单一实现持有，桌面端不重复实现。

## 验收标准

- [x] 冷缓存 `GET /api/tts/models` 期间主进程不再持续占用约 1 核：调用耗时只剩清单网络请求；同窗口口其它本地 API 无 >100ms 延迟尖峰（复测口径：`/api/tts/status` 200ms 间隔采样）。
- [x] 26 个已装模型场景下，设置页打开后的滚动不再出现秒级冻结。
- [x] 模型三态判定结果与修复前一致（同一份本地目录与清单）。
- [x] 响应中 `installedSha256` 为 `null`，前端渲染无变化、无报错。
- [x] `packages/tts` 单测覆盖：只读文件名的盘点忽略非 `.vvm`、目录不存在为空；无 sha 条目参与 `compareModels` 时仍得到正确的三态。
- [x] `pnpm typecheck`、`pnpm test` 通过。
- [x] `pnpm --filter @okashi/desktop build` 通过；桌面端实机打开设置页滚动验证。
- [x] 写 `change-log/0.60.4.md`，root 与 `apps/desktop/package.json` 版本同步到 0.60.4。

## 不在本任务内

- 调整 models 快照 TTL / 持久化清单缓存 / 改成懒加载或按需刷新。
- 引擎离线时 1Hz、最长 30s 的状态收敛轮询优化。
- 从 shared 类型与 service 映射中删除 `installedSha256` 字段。
- 模型列表 27 行（约 1650px）的布局/折叠改版。

## Notes

- 用户决策（2026-11-03）：建 Trellis 任务修复；范围选「只跳过清单哈希」，保留字段为 null。
