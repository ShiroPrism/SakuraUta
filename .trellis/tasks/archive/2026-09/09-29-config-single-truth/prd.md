# C5 配置单一解析：settings.json 真相 + env 降级为 override

## Goal

消除双套配置解析器：`data/settings.json` 是唯一持久真相，env 降级为 override；schema / 优先级 / 默认值只有一份实现（`@okashi/core` 纯函数），CLI 不再只能靠 env 工作（当前裸跑 rebuild 会清空索引）。

## Background

- 审计证据（A-04）：`docs/architecture-audit-2026-09-29.md` 第三节。两套 `findWorkspaceRoot`（`workspaceConfig.ts:10-30` / `cli.ts:32-47`）；两套 `getWorkspacePaths`（桌面 `runtime → settings → env → 默认`；CLI 只认 env）；默认值 `data/library` / `data/okashi.sqlite` / `data/dictionaries.sqlite` 各写一遍；`tokenizerDictionary` / `tts` 各读一份；`OKASHI_LIBRARY_DIR` 是 legacy 别名；桌面端每次 spawn 手抄 env（C1 后该机制消失）。
- 决策：ADR-0038 决策 6；父级设计 §2 C5。

## Requirements

- R1 `packages/core/src/workspace-settings.ts`（纯函数，无 fs、无 DB）：`SettingsJson` 类型、`DEFAULT_WORKSPACE_*` 常量、`resolveWorkspacePaths({ root, env, settings, runtime })`、`resolveTokenizerDictKind({ env, settings, prefer })`。优先级与默认值与现状**逐条等价**（桌面的 runtime → settings → env → 默认；CLI 的 env 仍优先）。
- R2 桌面 `workspaceConfig.ts` 改为「读文件 + 调纯函数」；删除重复的默认值与优先级分支。
- R3 CLI 增加读 `data/settings.json` 的能力（构建类命令的曲库路径与词典选择与设置页同源）；`OKASHI_LIBRARY_DIR` 保留在纯函数内并标注 legacy。
- R4 分词词典 desired / effective 双值语义（ADR-0020）不变，且成为「保存后需重建才生效」配置的样板写法（在注释中写明）。
- R5 单测：纯函数必须可在 Node 下独立测试（多组 env/settings/runtime 组合 + 默认值 + legacy 别名），落在 `packages/core/tests/`。

## Acceptance Criteria

- [ ] `packages/core` 新增模块无运行时依赖（不 import fs / better-sqlite3）；`pnpm test` 覆盖其矩阵用例。
- [ ] 桌面端行为不变：设置页读取路径、TTS 设置读取、词典 desired/effective 解析结果与改动前逐字段一致（用同一份 settings.json  fixture 比对）。
- [ ] **CLI 裸跑 `pnpm dev:cli -- rebuild` 不再清空索引**（读 settings.json 生效）；改完路径后 CLI `search` 与桌面端命中同一库。
- [ ] `grep -rn "data/okashi.sqlite\|data/dictionaries.sqlite\|data/library" packages/cli/src apps/desktop/src/main` 只剩一处（纯函数内的默认值）。
- [ ] `pnpm typecheck` / `pnpm test` 通过。

## 依赖与顺序

- 依赖 C1（C1 消除「每次 spawn 手抄 env」的机制后，CLI 裸跑成为真正需要修的路径；否则本批与 C1 的改动面重叠）。
- 与 C2/C3/C4 无冲突。

## 明确不做

- 不改 settings.json 的字段名与结构（它是既有契约；`patchSettingsJson` 的合并语义保留）。
- 不引入配置热重载、不引入 watch 配置、不做配置校验框架。
- 不改 desired/effective 的写入时序（ADR-0020）。
- 不改 `@okashi/jp-nlp` 的 `resolveJaDictKind` 内部优先级（core 的纯函数与它对齐即可，若有重复则在本批合并为一份）。

## Notes

- `design.md` / `implement.md` 在 start 前补齐（需先核对 `resolveJaDictKind` 与 core 新函数的职责边界，避免制造第二份优先级实现——这正是本批要消灭的模式）。
- 回滚：单批 `git revert`；无数据影响。