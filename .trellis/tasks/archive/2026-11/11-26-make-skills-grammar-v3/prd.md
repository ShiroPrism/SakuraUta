# Child 1: make-skills — Schema v3 纯文本无时间轴链路改造

- **Parent**: `11-26-lyrics-grammar-v3-content-only`
- **Target Repo**: `f:\make-skills`
- **Execution Order**: **第 1 步（先于 `11-26-sakurauta-grammar-v3`）**

## Goal

按照 `/skill-creator`（`f:\make-skills\.agents\skills\skill-creator\SKILL.md`）与 `f:\make-skills\AGENTS.md` 规范，将 `lyrics-grammar-sidecar` 与 `sakurauta-lyrics-workflow` 升级为 **Schema v3 纯内容无时间轴链路**，使语法分析从一开始就只消费无时间轴的纯双语文件与段落翻译文件，并提供确定性离线 `v2 → v3` 迁移脚本。

## Requirements

1. **Skill 改造遵循 `/skill-creator` 规范**：
   - 保留原有技能目录名与 `name` frontmatter（`lyrics-grammar-sidecar`、`sakurauta-lyrics-workflow`、`lyrics-translator`）。
   - 优化 frontmatter `description` 触发准确度，保持 `SKILL.md` 主体精炼（<500 行）并采用三层渐进式披露（细节放在 `references/`，确定性逻辑放 `scripts/`）。
   - 指令以解释 *why* 和清晰动作为主，减少生硬的纯大写禁令堆砌；在改写前保留旧版 snapshot 作为基线，编写 `evals/evals.json` 测试集并在修改后运行 `selftest.py` 与评估验证。
2. **核心输入彻底去时间轴**：
   - `lyrics-grammar-sidecar` 核心脚本（`verify_translation.py`、`scaffold_draft.py`、`audit_summary.py`、`prepare.py`、`finalize.py`、`validate_all.py`）唯一标准输入为 `<workdir>/bilingual-lyrics.json`（含纯正文与逐行译文、零时间戳、已按 ADR-0017 过滤标题/署名/空行）与 `<workdir>/blocks-plan.json`。
   - `audit_summary.py` 直接按 `sourceOrder` 配对原文与译文，移除时间戳头与按毫秒查表的配对方式。
3. **上游工作流衔接与外部双语 `.lrc` 兼容**：
   - `sakurauta-lyrics-workflow` 保持 `lyrics-translator` 的纯文本 `.tmp.txt` 翻译/审校体验；Stage 3 仲裁后、`lrc_merge.py` 之前确定性导出 `bilingual-lyrics.json` 交给 `lyrics-grammar-sidecar`，不再先 merge 回 `.lrc` 再冻结 `translated.lrc`。
   - 保留薄 `.lrc` 适配工具，将外部已有双语 `.lrc` 剥离时间轴并按 ADR-0017 过滤后导出 `bilingual-lyrics.json`；若缺失 `blocks-plan.json`，由 Grammar Child 先基于 `bilingual-lyrics.json` 产出自然语义分段 `blocks-plan.json` 后再运行 `scaffold_draft.py`。
4. **Schema v3 输出与离线 `v2 → v3` 迁移**：
   - 产出 `schema/v3/`，删除输出 JSON 中的 `timeMs`、`endTimeMs`、`startTimeMs`、`lrcFile`、`songId`、`lrcProjectionHash` 与 `b_meta` 块；`lineId` 改为 `l_001` 顺序标识，`source.contentHash` 仅哈希 NFC 正文行序列。
   - 新增 `migrate_v2_to_v3.py`，确定性、无损地将存量 v2 `.json` 转为 v3。
5. **Markdown 格式规范**：
   - `f:\make-skills` 所有修改的 `.md` 文件遵循 `AGENTS.md`（每个自然段单物理行，改后执行 `npm run format:md && npm run check:md`）。

## Acceptance Criteria

- [ ] 修改前已建立旧技能基线快照，并创建贴近真实场景的 `evals/evals.json` 测试集。
- [ ] `skills/lyrics-grammar-sidecar` 与 `skills/sakurauta-lyrics-workflow` 的 `SKILL.md` 及 `references/` 完成瘦身与更新，触发描述准确，渐进式披露清晰。
- [ ] `python -X utf8 skills\lyrics-grammar-sidecar\scripts\selftest.py` 全部通过（含 v3 schema、纯双语输入、`l_001` ID、`contentHash`、精确重复组、语义审计与隔离证明、`v2 → v3` 迁移、v1/v2 拒绝、外部双语 `.lrc` 适配）。
- [ ] 黄金向量 `skills/lyrics-grammar-sidecar/fixtures/golden-vectors.json` 与 `schema/v3/lyrics-grammar-analysis.schema.json` 已更新并可供 `SakuraUta` Child 2 对齐。
- [ ] `npm run check:md` 在 `f:\make-skills` 通过（exit code 0）。
- [ ] 完成 `/skill-creator` 评估闭环（运行测试用例如 `with_skill` vs `old_skill` 基线，并使用 `eval-viewer/generate_review.py` 生成结果供审阅，或记录完整评分与 benchmark 结果）。
