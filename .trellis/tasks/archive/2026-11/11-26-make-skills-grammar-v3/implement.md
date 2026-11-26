# Implementation Plan: make-skills Schema v3

## Ordered Steps

1. **Snapshot Baselines（`/skill-creator` 要求）**
   - 将现有 `skills/lyrics-grammar-sidecar` 与 `skills/sakurauta-lyrics-workflow` 快照至 `lyrics-grammar-sidecar-workspace/skill-snapshot/`（供后续 `old_skill` vs `with_skill` 对比评估）。
2. **Author `schema/v3/` & Core Libraries**
   - 在 `skills/lyrics-grammar-sidecar/schema/v3/` 编写 Schema v3 JSON Schema 文件（含 `bilingual-lyrics.schema.json`、`lyrics-grammar-analysis.schema.json` 等），清理 `schema/v2/`。
   - 更新 `scripts/sidecarlib.py` 并升级 `v2lib.py` → `v3lib.py`：实现 ADR-0017 正文过滤、`contentHash`（`sakurauta-lrc-content-projection-v3`）、`l_001` 顺序 ID、无时间轴校验规则及 v1/v2 拒绝。
3. **Update Pipeline Scripts & Add Migration Tool**
   - 新增/更新 `extract_bilingual.py`（支持 `.lrc + .tmp.txt` 和 `--from-bilingual-lrc` 两种入口，输出 `bilingual-lyrics.json`）。
   - 更新 `verify_translation.py`、`scaffold_draft.py`、`resolve_spans.py`、`discover_repetitions.py`、`prepare.py`、`audit_summary.py`、`validate.py`、`validate_audit.py`、`finalize.py`、`validate_all.py`、`status.py`。
   - 新增 `migrate_v2_to_v3.py` 确定性离线迁移脚本。
4. **Update Fixtures, Golden Vectors & `selftest.py`**
   - 将 `skills/lyrics-grammar-sidecar/fixtures/*` 与 `golden-vectors.json` 升级至 Schema v3（`bilingual-lyrics.json` + v3 `sidecar.json`）。
   - 重写并扩展 `scripts/selftest.py` 覆盖：v3 全链路、外部双语 `.lrc` 适配、`b_meta` 排除、`v2 → v3` 无损迁移、同句不同上下文译文保留、v1/v2 拒绝、篡改拒绝。
5. **Rewrite Skills & References per `/skill-creator`**
   - 更新 `skills/lyrics-grammar-sidecar/SKILL.md`、`references/draft-contract.md`、`references/semantic-audit-contract.md`。
   - 更新 `skills/sakurauta-lyrics-workflow/SKILL.md`（如有需要同步微调 `lyrics-translator/SKILL.md` 交接说明但不改动翻译核心逻辑）。
   - 创建 `evals/evals.json` 测试集；运行 `npm run format:md && npm run check:md`。
6. **Run Deterministic Self-Test & `/skill-creator` Evals**
   - 运行 `python -X utf8 skills\lyrics-grammar-sidecar\scripts\selftest.py`。
   - 按 `/skill-creator` 流程并排执行 `with_skill` 与 `old_skill` 评估、评分、生成 `benchmark.json`，必要时使用 `eval-viewer/generate_review.py` 输出审阅页面。

## Validation Commands

```powershell
cd f:\make-skills
python -X utf8 skills\lyrics-grammar-sidecar\scripts\selftest.py
npm run format:md
npm run check:md
```

## Review Gate

- `selftest.py` 退出码 0；`npm run check:md` 退出码 0。
- `schema/v3/lyrics-grammar-analysis.schema.json` 与 `fixtures/golden-vectors.json` 已就绪，可供 Child 2 直接消费。
