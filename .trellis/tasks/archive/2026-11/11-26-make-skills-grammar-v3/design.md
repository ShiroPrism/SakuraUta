# Design: make-skills Schema v3 改造

本子任务在 `f:\make-skills` 中实现 ADR-0078 定义的生成端契约与 `/skill-creator` 规范化重构。

## 1. 目录与 Schema 演进（`skills/lyrics-grammar-sidecar/`）

- **Schema v3 目录**：新增 `schema/v3/`（同步替代 `schema/v2/`，遵循 v3-only 不留双读包袱）：
  - `schema/v3/lyrics-grammar-analysis.schema.json`：
    - `schemaVersion`: `{ "const": 3 }`
    - `source`: required `["sourceLanguages", "lineCount", "contentHash"]`, `additionalProperties: false`（移除 `lrcFile`、`songId`、`lrcProjectionHash`）
    - `$defs.line`: required `["lineId", "sourceOrder", "text", "fingerprint", "role", "language"]`（移除 `timeMs`、`endTimeMs`）
    - `$defs.block`: required `["blockId", "lineIds", "meaning", "labels", "confidence"]`（移除 `startTimeMs`、`endTimeMs`）
  - `schema/v3/bilingual-lyrics.schema.json`：定义无时间轴纯双语输入契约（`sakurauta.bilingual-lyrics`, `schemaVersion: 1`）。
  - `schema/v3/repetition-candidates.schema.json`、`semantic-audit.schema.json`、`isolation-proof.schema.json`：将内部引用从 `sourceProjectionHash` / `lrcProjectionHash` 统一迁移为 `contentHash`（并移除 `lrcFile` / `songId` 强绑定）。

## 2. 核心库与脚本变更（`skills/lyrics-grammar-sidecar/scripts/`）

### 2.1 `sidecarlib.py` & `v3lib.py`（重命名或替代 `v2lib.py`）

- **ADR-0017 正文过滤函数**：与 `SakuraUta/packages/lyric-parser/src/lrc.ts` 保持完全一致：
  - 排除空行、无时间戳行、署名行（`is_credit_line`）、同时间戳译文行（同时间戳第 2 条起）以及首部定时「标题 - 艺人」行（`time_ms <= 2500` 且匹配 `songId`/文件名参考字段时排除；同时在纯文本模式提供 `extract_bilingual` 统一过滤）。
- **内容投影与标识**：
  - `content_hash(lines)`: `sha256("sakurauta-lrc-content-projection-v3\n" + str(len(lines)) + "\n" + "\n".join(nfc(t) for t in lines))`
  - `make_line_id(source_order)`: `f"l_{source_order + 1:03d}"`
  - `line_fingerprint(text)`: 保留 `sha256("sakurauta-lyric-text-fingerprint-v1\n" + nfc(text))`
- **隔离证明与草稿校验**：
  - `record_isolation.py` / `prepare.py` / `finalize.py` / `validate_all.py` 的输入源锚定改为 `bilingual-lyrics.json` 的 `contentHash` 与 draft SHA-256，不再把 `.lrc` 当核心流水线必填参数。

### 2.2 `extract_bilingual.py`（替代 `project_source.py` 作为标准前置提取器；可保留 `project_source.py` 仅作兼容别名或按规范清理）

提供两个明确入口模式：
1. **双轨工作流模式（`.lrc` + `.tmp.txt` → `bilingual-lyrics.json`）**：
   - 从 `.lrc` 提取 ADR-0017 过滤后的纯正文行序列（立即丢弃时间戳，不落盘时间轴）；
   - 按 `lyrics-translator` 规则读取已审校/仲裁的 `.tmp.txt`（支持同句在不同上下文的不同译文，按顺序消费交替行；拟声词/未译行 `translation: null`）；
   - 计算 `lineId`（`l_001`…）、`fingerprint`、`contentHash`，写出 `<workdir>/bilingual-lyrics.json`。
2. **外部双语 `.lrc` 适配模式（`--from-bilingual-lrc <bilingual.lrc>`）**：
   - 解析双语 `.lrc`，剥离所有时间戳并按 ADR-0017 过滤；同时间戳组的第 1 行为 `text`，后续同行组并置译文为 `translation`；
   - 写出同一份 `<workdir>/bilingual-lyrics.json`。

### 2.3 `verify_translation.py`、`scaffold_draft.py`、`audit_summary.py`

- **`verify_translation.py`**：校验 `<workdir>/bilingual-lyrics.json` 结构、行数、非空原文与译文比例（纯器乐/拟声词情况放行逻辑与原门禁等价），冻结写入 `<workdir>/bilingual-lyrics.frozen.json`（或原地哈希锁定）及 `translation-manifest.json`（记录 `contentHash` 与 `bilingualSha256`，不再产生 `translated.lrc`）。
- **`scaffold_draft.py`**：
  - 读取 `bilingual-lyrics.json` 与 `blocks-plan.json`。
  - 彻底删除 `b_meta` 元数据块自动检测与生成逻辑（不再假定首行是标题）。
  - 删除 `lines[].timeMs`、`blocks[].startTimeMs`、`blocks[].endTimeMs` 与旧 `source` 字段。
  - 打印紧凑 `DRAFT INDEX`（`[b_01] 1 | l_001 | 原文`）和 `REPETITION GROUPS`。
- **`audit_summary.py`**：
  - 直接从 frozen `bilingual-lyrics.json` 按 `sourceOrder` 读取每行的 `translation`（彻底告别 `trans_map[t_ms]` 毫秒查表与覆盖风险）。
  - Block 标题行不再输出 `(MM:SS.xx -> MM:SS.xx)`，仅输出 `--- Block b_01 [labels] ---`。

### 2.4 `migrate_v2_to_v3.py`

- 支持单文件与目录批量/单文件模式（`--in-place` / `--output` / `--dry-run`）。
- 对每个 v2 `.json`：
  1. 过滤掉 `discourse:metadata` 块及其专属 `lines`、`meaningUnits`、`grammarNotes`、`uncertainties`；
  2. 对剩余行按 `sourceOrder` 重排为 `0..N-1`，重算 `lineId = l_001..`，删除 `timeMs` / `endTimeMs`；
  3. 重写 `blocks`（删 `startTimeMs` / `endTimeMs`，更新 `lineIds`）及所有 `sourceSegments[].lineId`；
  4. 重写 `source = { sourceLanguages, lineCount, contentHash }`，`schemaVersion = 3`；
  5. 运行 v3 全量校验并原子写回。

## 3. Workflow 与 Skill 文档改写（按 `/skill-creator`）

- **`skills/sakurauta-lyrics-workflow/SKILL.md`**：
  - Phase 1 顺序更新：`lrc_strip.py` → Stage 1/2/3（读写 `.tmp.txt` + `blocks-plan.json`）→ `extract_bilingual.py` 导出 `<workdir>/bilingual-lyrics.json` → `lrc_merge.py` 写回用户 `.lrc`（完成翻译交付）→ `verify_translation.py` 冻结 `bilingual-lyrics.json` → Phase 2/3/4 全程脱离 `.lrc` 仅消费 `bilingual-lyrics.json` + `blocks-plan.json`。
  - 精简篇幅至 <500 行，用清晰的意图说明取代冗余示例，更新 `description` 触发场景。
- **`skills/lyrics-grammar-sidecar/SKILL.md` & `references/*.md`**：
  - 说明 Grammar Child 新增前置规则：当收到外部双语 `.lrc` 转出的 `bilingual-lyrics.json` 且 `<workdir>/blocks-plan.json` 尚不存在时，Grammar Child 先基于 `bilingual-lyrics.json` 产出自然语义分段的 `blocks-plan.json`，再运行 `scaffold_draft.py`（绝不退回按固定行数切块）。
  - 删除 `translated.lrc`、`source-projection.json`、`lrcProjectionHash`、`b_meta`、`timeMs` 等旧概念。
  - 更新 `references/draft-contract.md` 与 `references/semantic-audit-contract.md`。

## 4. `/skill-creator` 评估与 Markdown 门禁

- **Baseline 快照**：改造前先拷贝 `lyrics-grammar-sidecar` 与 `sakurauta-lyrics-workflow` 到 `lyrics-grammar-sidecar-workspace/skill-snapshot/`（遵循 `/skill-creator` 约定，不提交到正式 `skills/`；注意 `.gitignore`）。
- **测试集（`evals/evals.json`）**：设计 3 个代表性任务：
  1. 从纯双语文本 + `blocks-plan.json` 生成完整 Schema v3 sidecar（含重复副歌复用）；
  2. 从外部已有双语 `.lrc`（无 `blocks-plan.json`、含 Cover 时间轴差异与 `[00:00.00]Artist - Song` 标题行）进入 grammar-only 模式产出 v3 sidecar；
  3. 端到端翻译 + v3 语法分析工作流，检验不再有时间轴污染 `audit_summary.py`。
- **Formatter**：所有新建/编辑 Markdown 运行 `npm run format:md && npm run check:md`。
