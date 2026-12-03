# Schema v4 `.suta` 精简瘦身与无损迁移实施计划

## 阶段划分与前置条件

- 严格按 `Phase A → Phase B → Phase C → Phase D → Phase E` 顺序推进；
- 每阶段完成后执行该阶段门禁，确认通过再进入下一阶段。

---

## Phase A：`SakuraUta` Schema v4 核心契约、桌面端与测试升级

### A.1 核心容器与 Schema v4 契约
- [x] 修改 `packages/core/src/suta-bundle.ts`：`serializeSutaBundle` 改为半紧凑格式（`lrc` 逐行缩进，其余字段紧凑单行 JSON），同步调整或新增对应注释。
- [x] 修改 `packages/core/src/lyrics-grammar.ts`：
  - 升级 `LYRICS_GRAMMAR_ANALYSIS_SCHEMA_VERSION = 4 as const`，移除 `LYRICS_GRAMMAR_FINGERPRINT_VERSION` 与 `grammarLineFingerprint`；
  - 更新 `LYRICS_GRAMMAR_ANALYSIS_JSON_SCHEMA` 与 TS 类型（移除 `lines` 与 `sourceSegments[].text`，保留 `HydratedGrammarAnalysisV4` 供运行时注入）；
  - `validateGrammarAnalysisV4` 明确拒收 `schemaVersion` 1/2/3（`unsupported-schema-version`）；
  - `anchorGrammarAnalysisToLrc` 收紧为严格 `lineCount + contentHash` 匹配，结合 `projection` 校验 `sourceSegments` 码点边界、`phrase.surface` 与 `repetitionGroups` 等价性，补水返回 `{ status: 'ready', alignment: 'full', ... }`，不匹配返回 `unmatched`；移除死 LCS / `partial` 逻辑；
  - 同步更新 `packages/core/src/index.ts` 导出。
- [x] 运行 `pnpm --filter @okashi/core build && pnpm --filter @okashi/core typecheck` 排查类型受影响点。

### A.2 桌面端与测试夹具同步
- [x] 修改 `apps/desktop/src/main/services/grammarSidecar.ts`：拦截 `schemaVersion === 1 | 2 | 3` 返回 `unsupported-schema-version`，接入 `validateGrammarAnalysisV4` 与 v4 补水结果。
- [x] 清理桌面端废弃的 `partial` 横幅链路与 i18n 文案：`apps/desktop/src/renderer/utils/grammarPanel.ts`、`apps/desktop/src/renderer/components/GrammarSidecarPanel.vue`、`apps/desktop/src/renderer/i18n/locales/zh-CN.ts`、`apps/desktop/src/renderer/i18n/locales/en.ts`。
- [x] 同步更新受影响测试与黄金夹具：
  - `packages/core/tests/lyrics-grammar-contract.test.ts`、`packages/core/tests/suta-bundle.test.ts`
  - `packages/indexer/tests/external-youtube.test.ts`、`packages/indexer/tests/suta-scanner-indexer.test.ts`
  - `apps/desktop/tests/grammar-panel.test.mjs`、`apps/desktop/tests/grammar-sidecar.test.mjs`、`apps/desktop/tests/grammar-handler.test.mjs`、`apps/desktop/tests/lyrics-timeline-file-editor.test.mjs`、`apps/desktop/tests/i18n-locales-parity.test.mjs`
  - `tests/fixtures/lyrics-grammar/`（各语言 fixture `sidecar.json`、`schema-v4.json`、`golden-vectors.json`、新增 `schema-version-v3.json` 拒收夹具）与 `tests/check-lyrics-grammar.mjs`
- [x] **Phase A 校验**：`pnpm --filter @okashi/core test`、`pnpm --filter @okashi/indexer test`、`pnpm --filter @okashi/desktop typecheck` 与桌面语法/时间轴/i18n 单测全过。

---

## Phase B：`make-skills` Schema v4 工具链与离线迁移脚本

### B.1 Schema 与共享库
- [x] 新增 `f:\make-skills\skills\lyrics-grammar-sidecar\schema\v4\`（`bilingual-lyrics.schema.json` v2、`lyrics-grammar-analysis.schema.json` v4 及其余 4 个 schema），移除 `schema/v3/`。
- [x] 更新 `f:\make-skills\skills\lyrics-grammar-sidecar\scripts\sidecarlib.py`：`SCHEMA_VERSION = 4`、`BILINGUAL_VERSION = 2`、移除 `grammar_line_fingerprint`、新增 `serialize_suta_bundle` 与 `write_suta_bundle_atomic`、`bilingual` v2 读写校验。
- [x] 将 `v3lib.py` 升级为 `v4lib.py` 并更新所有调用脚本（`extract_bilingual.py`、`verify_translation.py`、`scaffold_draft.py`、`resolve_spans.py`、`discover_repetitions.py`、`prepare.py`、`audit_summary.py`、`validate_audit.py`、`finalize.py`、`validate.py`、`validate_all.py`、`status.py`、`record_isolation.py`）。

### B.2 离线无损迁移脚本与技能文档
- [x] 新增 `f:\make-skills\skills\lyrics-grammar-sidecar\scripts\migrate_v3_to_v4.py`：支持 `--dry-run`、`--backup-dir`、单文件与目录递归、坏文件跳过报告、转换后 v4 `validate_suta_bundle` 校验与原子写回。
- [x] 更新 `f:\make-skills\skills\lyrics-grammar-sidecar\fixtures\golden-vectors.json` 与 `scripts\selftest.py`（覆盖 v4 校验、v1/v2/v3 拒收、`resolve_spans` 剥离 `seg.text`、半紧凑 `.suta` 序列化、`migrate_v3_to_v4.py` 正反例）。
- [x] 更新 `skills/lyrics-grammar-sidecar/SKILL.md`（升版本）、`references/draft-contract.md`、`references/semantic-audit-contract.md` 与 `skills/sakurauta-lyrics-workflow/SKILL.md`。
- [x] **Phase B 校验**：
  - `python -X utf8 f:\make-skills\skills\lyrics-grammar-sidecar\scripts\selftest.py` 全过；
  - `npm --prefix f:\make-skills run format:md && npm --prefix f:\make-skills run check:md` 通过。

---

## Phase C：双仓联调与全仓回归门禁

- [x] 在 `f:\SakuraUta` 运行：
  - `pnpm check:lyrics-grammar --generator-dir f:\make-skills\skills\lyrics-grammar-sidecar`
  - `pnpm typecheck && pnpm test`
  - `pnpm check:architecture`
  - `pnpm --filter @okashi/desktop build`
- [x] 检查点：确认双仓测试、黄金向量与桌面端构建 0 错误。

---

## Phase D：`F:\Music` 存量 `.suta` 迁移与体积验证
2026-12-04 只读预演（Python 与 APP 交叉一致）：`F:\Music\ja` 顶层 1,313 份，1,311 份可转、2 份 `surface-mismatch`，预估 105,927,915 → 39,190,017 字节（−63.00%）。递归全库 1,387 份，1,378 份可转。另有 7 份来源内容失配（`ja/孤儿歌词` 3、`jp-lrc-audit/suta待重建备份` 4）。用户已确认迁移全库 1,378 份合法文件。用原版 v3 校验器复核，9 份异常均在迁移前即无法通过。原文件哈希清单与 Python 预演报告在临时目录，文件名分别为 `sakurauta-v4-D-app-preflight.json` 和 `sakurauta-v4-D-dry-run.json`。


- [x] **回滚检查点**：先执行 `python -X utf8 f:\make-skills\skills\lyrics-grammar-sidecar\scripts\migrate_v3_to_v4.py "F:\Music" --dry-run`，核对预期转换数量与跳过清单（确认包含 2 个已知 `surface-mismatch` 文件且无意外跳过）。
- [x] 执行正式迁移（保留必要备份目录或日志）：将 `F:\Music` 合法 v3 `.suta` 原位无损转为 v4。
- [x] 双端验证：
  - 使用 `validate.py` 批量校验迁移后的 `.suta` 文件；
  - 使用 `SakuraUta` `@okashi/core` + `@okashi/lyric-parser` 对 `F:\Music\ja` 全部 1,313 份文件校验（预期 `full: 1311, unmatched: 0, invalid: 2`）；
  - 统计迁移前后字节体积并记录实际瘦身数据（预期 `101.02 MB → ~37 MB`）。

---


正式验收（2026-12-04）：迁移 1,378 份，跳过 9 份，无 I/O 错误。Python 校验通过 1,378 份 v4，App 读取得到 1,378 份 ready/full、9 份保留的旧版 invalid、0 份 unmatched。备份目录 F:\Music-suta-v3-backup-2026-12-04 的 1,378 份原件 SHA-256 全部一致，9 份跳过文件在原路径逐字节一致。全库 112,490,976 → 41,923,572 字节。日志在系统临时目录，文件名为 sakurauta-v4-D-migration.json、sakurauta-v4-D-python-verified.json 和 sakurauta-v4-D-app-verified.json。
## Phase E：ADR、Spec 与变更日志收尾

- [x] 新建 `docs/adr/0084-suta-grammar-v4-compact-projection.md`，记录 Schema v4 决策背景、半紧凑排版、零双读边界与离线无损迁移方案。
- [x] 更新 `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md` 对齐 Schema v4 契约。
- [x] 新增 `change-log/` 版本记录并检查 `pnpm check:agents-budget` 与 `pnpm check:architecture`。
