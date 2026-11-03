# 设计：语音合成设置页角色视角

## 1. 数据与真相来源

| 数据 | 来源 | 说明 |
| --- | --- | --- |
| 已装 / 缺失 / 清单外 | `GET /api/tts/models`（现有三态） | 判定只看文件名，0.60.4 起不读文件字节 |
| 角色可用数 | 引擎 `GET /speakers`（`useTtsEngine.voices`） | 只有已加载模型才有角色；离线=未知 |
| 文件 → 角色名 | 官方 `voicevox_vvm` README 表 → 生成物 | 无版本承诺，best-effort；表外为空 |

**明确不做**：读取本地 `.vvm` 的 `metas.json`（需给 `@okashi/tts` 加 `yauzl`，并对 26 个 GB 级 zip 做随机读，违反 0.60.4 的主进程 I/O 约束）；运行时抓 README；HTTP Range 读取资产元数据。

## 2. 生成映射（`@okashi/tts`）

新增生成脚本 `scripts/generate-vvm-character-map.mts`（`tsx` 执行，root script `gen:vvm-character-map`）：

- 抓 `https://raw.githubusercontent.com/VOICEVOX/voicevox_vvm/master/README.md`，解析三张表（`トーク` / `ソング` / `Nemo トーク`）；行格式 `VVM文件名 | 話者名 | スタイル名 | スタイルID`，允许同一文件名多行。
- 抓 `env.json` 的 `VOICEVOX_RESOURCE_VERSION`（best-effort）与 README 最新 commit SHA（GitHub API，best-effort）；失败记 `'unknown'`，不阻塞生成。
- 校验锚点：`0.vvm`、`s0.vvm`、`n0.vvm` 必须存在且表格非空，否则失败（防止把错误页写成空表）。
- 输出 `packages/tts/src/vvm-character-map.generated.ts`（提交进仓库）：
  - `VVM_CHARACTER_MAP`：`Record<filename, readonly { speaker, style, styleId }[]>`，文件名按自然序输出。
  - `VVM_CHARACTER_MAP_SOURCE`：`{ readmeUrl, resourceVersion, readmeCommit, fetchedAt }`。
  - 文件头 `AUTO-GENERATED … do not edit`，写明重跑命令。
- `--check`：内存生成并与现有文件比较，不一致退出 1（供手动/CI 校验，本轮不接入 CI）。

手写 helper `packages/tts/src/vvm-character-map.ts`（从 `index.ts` 导出）：

- `vvmStylesForFile(file)` → 原始行（只读）。
- `vvmCharactersForFile(file)` → 按表内首次出现顺序去重的 `speaker` 名数组；表外 → `[]`。

## 3. 接口契约

`apps/desktop/src/shared/types/tts.ts`：

```ts
export interface TtsModelInfo {
  // …现有字段不变
  /** 官方映射表中的角色名（去重、按表内顺序）；表外文件为空数组。 */
  characters: string[];
}
```

`ttsService.getModelsSnapshot`：在现有 `compareModels` 结果上补 `characters: vvmCharactersForFile(item.name)`。不新增端点、不改状态判定、不改下载/安装链路。唯一消费方 `TtsSettingsPanel` 同步。

## 4. UI 结构（`TtsSettingsPanel.vue`）

保持「引擎 → 角色 → 角色模型 → 合成缓存」顺序；引擎区不动。

### 角色（原声线）

- 标题「角色」；说明「仅影响朗读；本应用固定使用ノーマル风格。音量另见『音量补偿』。」
- `Select` 的 `aria-label` 改为「TTS 角色」；`disabled` 逻辑（引擎非在线 / 无角色）不变；`voiceId` 存取不变。

### 角色模型

- 标题行：`角色模型` + Info 按钮；右侧弱化 meta：`清单 {manifestTag ?? '—'} · {已匹配 | 回落 latest}`。
- Info 浮层（沿用 TokenizerView 的 `group` + `role="tooltip"` + hover/focus-within，260px）：承载原长说明（core 版本匹配、只补缺不覆盖、安装/导入后需重启、表外角色名可能缺失）。
- 摘要：`已安装 N 个模型 · M 个角色可用`；N = `models` 中非 missing 数；M 在线 = `voices.length`，离线 = `—`，未安装引擎 = 一行「未检测到引擎，无法管理模型」。
- 缺失包列表：仅 `missingModels.length > 0` 时渲染；每行 = 图标 + 角色名（`characters.join(' / ')`；空则「官方模型包」+ 次级提示「安装并重启后角色出现在上方」）+ 大小/下载按钮（沿用现有 gate 文案与 disabled）。下载仍按文件资产。
- 空态：`models` 已加载且无 missing → 一行 muted「官方清单内的模型已全部安装（{tag}）。」。
- 保留：`manifestFallbackWarning`、`downloadGate.reason`、`models.error`、加载中提示、安装进度、待重启、回滚/engine_broken、导入本地 `.vvm`。
- 诊断折叠：`模型明细（诊断）` 按钮（Secondary/ghost，`aria-expanded` + `aria-controls`，chevron 旋转），展开后列出全部 `models`：文件名 + 角色名（空为「未知角色」）+ 大小 + 状态徽标（`已安装` / `清单外` / `缺失`）。默认折叠。
- 失败/重启/回滚横幅文案保持现状（文件名作为证据）。

### 纯函数与测试

新增 `apps/desktop/src/renderer/utils/ttsModelDisplay.ts`：

- `installedModelCount(models)`、`missingModels(models)`
- `modelCharacterLabel(model)` / `diagnosticsCharacterLabel(model)`
- `modelStateLabel(state)` / `modelStateBadgeClass(state)`
- `roleSummaryText(models, voiceCount, state)`（含离线/未安装分支）

单测 `apps/desktop/tests/tts-model-display.test.mjs`（现有 renderer `.mjs` 测试风格）。

## 5. 兼容性与回滚

- 设置文件、`/api/settings/tts`、`voiceId`、语速、引擎路径、缓存、下载/重启/回滚均不变；无 DB/schema 变更。
- `TtsModelInfo.characters` 为新增字段；旧数据/旧响应缺省时按 `[]` 处理（服务端总是提供）。
- 生成物随仓库提交，构建离线可用；升级/回滚只需重跑脚本或还原文件。
- 回滚形状：revert 本任务提交即可恢复旧列表；无数据迁移。

## 6. 风险与取舍

| 风险 | 取舍 / 缓解 |
| --- | --- |
| README 表无版本标记、可能漂移 | 角色名仅 best-effort；表外回退；生成物记录 commit/日期；不承诺一致性 |
| 多角色/多文件映射 | 下载单位保持模型包；角色名只作标签；诊断区展示完整文件列表 |
| 角色数依赖引擎在线 | 离线显示「—」，不用映射表估算「可用」 |
| 折叠区信息回归 | 保留文件名/大小/状态/角色，排查路径不丢 |
| UI 变长回归 | 主视图只有摘要 + 缺失项（通常为空）；诊断默认折叠 |

## 7. 验证矩阵

- 包级：`pnpm --filter @okashi/tts test`（映射 helper/生成物锚点）、`pnpm typecheck`。
- 渲染层：`pnpm check:renderer`（新增 display 纯函数测试）；`pnpm test`。
- 构建/门禁：`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`。
- 实机（CDP，重启 dev）：在线（26 模型 / 43 角色 / 空态 / 诊断 26 行含 22/23/24 清单外 / Info 浮层）、离线（角色数「—」）、未安装（提示行）；`/api/tts/models` 冷缓存主进程 CPU 无尖峰（0.60.4 回归）。
- 设计：实施前按 impeccable 要求加载 context 与 craft-floor；改完按真实窗口尺寸验证几何与可访问性（aria-expanded / tooltip / 徽标对比度）。

## 8. 文档与版本

- `CONTEXT.md` §语音合成：角色（character）、风格（style，固定ノーマル）、模型（VVM 文件/资源包）三个术语与关系。
- `.agents/skills/project-verify/references/desktop-tts.md`：新增「角色视角 / 空态 / 诊断折叠 / 不读模型字节」回归项。
- `change-log/0.61.0.md`；root 与 `apps/desktop/package.json` → `0.61.0`（功能/UX 变更，升次版本）。
