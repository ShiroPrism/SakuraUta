# 实施计划：语音合成设置页角色视角

## 前置

- 实施 UI 前执行 impeccable 要求：`scripts/impeccable.cmd context --target apps/desktop/src/renderer/components/TtsSettingsPanel.vue`，并阅读 `reference/craft-floor.md`；正式修改前确认 token/组件契约（本任务不新增组件/颜色）。
- 本任务不引入新依赖（不读本地 zip）；生成脚本只在开发期联网。

## 步骤

### 1. 生成映射（`@okashi/tts` 数据侧，可独立回滚）

- [x] 新增 `scripts/generate-vvm-character-map.mts`：抓 README + `env.json` + README commit（best-effort），解析 `トーク` / `ソング` / `Nemo トーク` 三表，锚点校验（`0.vvm` / `s0.vvm` / `n0.vvm` 非空），支持 `--check`。
- [x] root `package.json` 增加 `"gen:vvm-character-map": "tsx scripts/generate-vvm-character-map.mts"`。
- [x] 运行 `pnpm gen:vvm-character-map`，检查生成物：
  - 头部含来源 URL / resourceVersion / commit / fetchedAt；
  - `0.vvm` = 四国めたん / ずんだもん / 春日部つむぎ / 雨晴はう；
  - `s0.vvm` 30 个 speaker；`n0.vvm` 含 女声1 / 男声2；
  - `--check` 通过。
- [x] 提交生成物（`packages/tts/src/vvm-character-map.generated.ts`）。

### 2. 映射 helper 与包测试

- [x] 新增 `packages/tts/src/vvm-character-map.ts`：`vvmStylesForFile` / `vvmCharactersForFile`（去重、保持表内顺序、表外 `[]`）。
- [x] `packages/tts/src/index.ts` 导出 helper 与生成物类型。
- [x] 新增 `packages/tts/tests/vvm-character-map.test.ts`：锚点文件非空、`0.vvm` 含 4 角色、表外返回空、去重顺序稳定。
- [x] `pnpm --filter @okashi/tts test` 通过。

### 3. 契约扩展

- [x] `apps/desktop/src/shared/types/tts.ts`：`TtsModelInfo.characters: string[]`（含注释：表外空数组、best-effort）。
- [x] `apps/desktop/src/main/services/ttsService.ts`：`getModelsSnapshot` 结果补 `characters: vvmCharactersForFile(item.name)`；不改三态/下载/安装逻辑。
- [x] `pnpm --filter @okashi/desktop typecheck`（或根 `pnpm typecheck`）通过。

### 4. 展示纯函数与渲染层测试

- [x] 新增 `apps/desktop/src/renderer/utils/ttsModelDisplay.ts`：
  - `installedModelCount` / `missingModels`
  - `modelCharacterLabel`（缺失行）/ `diagnosticsCharacterLabel`
  - `modelStateLabel` / `modelStateBadgeClass`（从组件抽取）
  - `roleSummaryText`（在线 / 离线 / 未安装分支）
- [x] 新增 `apps/desktop/tests/tts-model-display.test.mjs`：覆盖空数组、表外、离线「—」、未安装提示、missing 选择。
- [x] `pnpm check:renderer` 通过。

### 5. 面板重排（UI）

- [x] `TtsSettingsPanel.vue`：
  - 「声线」→「角色」；说明与 `aria-label` 更新；`voiceId` 逻辑不动。
  - 标题行 `角色模型` + Info tooltip（沿用 TokenizerView 的 group/focus-within 浮层，260px）；右侧 meta 简化为 `清单 X · 已匹配/回落 latest`。
  - 摘要行 `已安装 N 个模型 · M 个角色可用`；离线角色数「—」；未安装引擎显示提示行。
  - 缺失包列表仅 missing 时渲染（角色名 / 官方模型包回退）；空态一行；保留 fallback 警示、下载闸门原因、进度、待重启、回滚横幅、导入按钮。
  - 「模型明细（诊断）」折叠：`aria-expanded`/`aria-controls`，行 = 文件名 + 角色/未知角色 + 大小 + 状态徽标（已安装 / 清单外 / 缺失）。
  - 删除主视图里的 26 行文件列表；不新增颜色/组件/动画体系。
- [x] 用真实数据（在线：26 模型 / 43 角色）在 dev 实例检查：主视图无 `.vvm`；空态正确；诊断展开正确；Info 浮层键盘可达；窄窗口（900×700）无横向溢出。
- [x] 离线（停引擎）检查：角色数「—」、摘要与诊断仍可用；恢复引擎后状态正确。

### 6. 文档与版本

- [x] `CONTEXT.md` §语音合成：角色 / 风格 / 模型（VVM）术语与关系（domain glossary；docs/glossary.md 明确领域词归 CONTEXT.md）。
- [x] `.agents/skills/project-verify/references/desktop-tts.md`：新增角色视角回归项（主视图无文件名、空态、诊断折叠、角色数只认 `/speakers`、仍不读模型字节）。
- [x] `change-log/0.61.0.md`；root 与 `apps/desktop/package.json` → `0.61.0`。
- [x] `pnpm check:agents-budget`（若触及 AGENTS；本任务预计不触及）。

## 验证命令

```bash
pnpm --filter @okashi/tts test
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm check:architecture
pnpm --filter @okashi/desktop build
# 重启 dev 后 CDP 实机（在线 / 离线 / 空态 / 诊断 / Info / 窄窗口）
# 回归：冷缓存 GET /api/tts/models 期间主进程 CPU 无 1 核级持续占用（0.60.4）
```

缺失分支说明：实机当前 `missing = 0`，缺失行通过与展示纯函数单测 + 模板审查覆盖；不在真实曲库/引擎目录里制造缺失文件。

## 评审门

- Gate A（步骤 2 后）：生成物锚点与来源元数据正确。
- Gate B（步骤 5 后）：主视图无文件名、空态/诊断/离线三态符合 PRD 文案与 DESIGN。
- Gate C（提交前）：全部验证命令 + 实机证据齐全；`change-log` 与版本号一致。

## 回滚点

- 步骤 1–2 为纯新增（生成物 + helper），回滚不影响现有 UI。
- 步骤 3 为纯增量字段；回滚后 UI 可继续使用旧列表。
- 步骤 5 UI 改动独立提交；回滚该提交即恢复文件列表，数据侧可保留或一并还原。
- 无 schema / 设置迁移；`voiceId` 等持久化语义不变。

## 提交建议

1. `feat(tts): VVM 角色映射生成物与清单契约`（步骤 1–3）
2. `feat(desktop): 设置页语音合成改为角色视角与缺包补齐`（步骤 4–6）
3. `chore(task): archive 11-03-tts-character-settings`
