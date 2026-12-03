# Schema v4 `.suta` 精简瘦身与无损迁移 PRD

## 1. 背景与痛点

当前 `F:\Music\jp` 目录下 1,313 份 Schema v3 `.suta` 歌词学习包总体积达 **101.02 MB**，拆解构成后存在显著结构冗余：

1. **格式空白占用过大**：`indent=2` 美化缩进与换行在深层嵌套的 `sourceSegments` 上消耗了 **42.55 MB（42.1%）**。
2. **`grammar.lines` 整段冗余**：`.suta` 已内置 `lrc` 行数组作为歌词原文载体，但 `grammar.lines` 仍重复保存了逐行原文及派生字段，总计 **16.53 MB（占纯 JSON 的 28.3%）**，其中逐行 `fingerprint`（SHA-256）占 **5.95 MB**、`languageSpans` 占 **3.71 MB**、`text` 占 **2.67 MB**。
3. **`sourceSegments[].text` 多处重复抄写**：在 `meaningUnits`（2.67 MB）、`phrases`（1.67 MB）与 `repetitionGroups`（1.17 MB）中合计重复占用 **5.51 MB**。
4. **LLM 上下文噪音**：在 `make-skills` 生成流水线中，`bilingual-lyrics.frozen.json` 与 `analysis-candidate.json` 携带的逐行 64 位十六进制 `fingerprint` 每次向 Grammar Child / Audit Child 注入约 2,000–4,000 个无语义 token，浪费成本并干扰长歌注意力。

目标是在**不丢失任何歌词学习语义与编辑能力**的前提下，将内嵌 `grammar` 协议升级至 **Schema v4**，将存量 1,313 份 `.suta` 从 **101.02 MB** 精简至约 **37 MB**（瘦身幅度 **> 60%**），并同步净化 `make-skills` 中间产物上下文。

---

## 2. 已锁定核心决策

1. **半紧凑 `.suta` 序列化排版**：
   - 保持 `.suta` 容器 `schema: "sakurauta.lyric-study-bundle"` 与 `formatVersion: 1` 不变；
   - 顶层 `lrc` 字符串数组保持**每行一条**（含 4 空格缩进），保留 Git 仓库逐行 diff 审校译文与时间轴的可读性；
   - 顶层 `audioSources`（可选）与 `grammar` 采用紧凑单行 JSON 序列化（`separators=(",", ":")` / `JSON.stringify`）。
2. **Schema v4 彻底移除持久化 `grammar.lines` 与 `sourceSegments[].text`**：
   - `grammar`（`schemaVersion: 4`）删除顶层 `lines` 数组（连带彻底移除逐行 `fingerprint`、`languageSpans`、`role` 与重复 `text`）；
   - `sourceSegments[]` 仅保留 `{ lineId, start, end }`（Unicode 码点闭开区间 `[start, end)`），移除冗余 `text`；
   - 保留顶层 `source: { sourceLanguages, lineCount, contentHash }`，以 `.suta` 内嵌 `lrc` 的 ADR-0017 规范投影作为唯一原文真相；
   - 匹配策略收紧为严格全文内容一致性：时间轴编辑或仅修改译文行保持 `contentHash` 不变，继续返回 `ready`；若内嵌 `lrc` 正文行被增删改导致 `lineCount` 或 `contentHash` 失配，明确返回 `unmatched`，不再维持 `partial` 部分降级状态与横幅提示。
3. **Schema v4-only 与确定性无损迁移**：
   - 遵循 ADR-0030 / ADR-0078「零历史双读」原则：SakuraUta 与 `make-skills` 只接受 `schemaVersion: 4`；遇到 v1 / v2 / v3 一律显式返回 `unsupported-schema-version`；
   - 提供独立、确定性的 `v3 → v4` 离线无损迁移脚本，对 `F:\Music` 存量合法 v3 `.suta` 一键迁移为 v4（零 LLM 消耗）。
4. **Skill 中间产物去哈希**：
   - `bilingual-lyrics.json` 升级至 `schemaVersion: 2`，移除逐行 `fingerprint` 字段；
   - 作者编写的 `enrichment.json` 保持 `{"lineId", "text"}` 友好书写格式，由 `resolve_spans.py` 解析并最终只以 `{ lineId, start, end }` 落盘。

---

## 3. 范围边界

### 包含范围
- **`SakuraUta` 仓库**：
  - `@okashi/core`：Schema v4 契约、序列化器、校验器与基于 `projection` 的内存补水（Hydration）逻辑；
  - `apps/desktop`：`grammarSidecar.ts` 版本拦截与只读加载、时间轴编辑半紧凑写回、渲染层清理废弃的 `partial` 对齐提示及相关 i18n 文案与测试；
  - `packages/indexer`、`tests/fixtures/lyrics-grammar`、`tests/check-lyrics-grammar.mjs` 契约夹具与回归门禁同步升级；
  - 新增架构决策记录（ADR-0084）、更新 `.trellis/spec/frontend/lyrics-grammar-sidecar-contract.md` 与 `change-log/`。
- **`make-skills` 仓库**：
  - `skills/lyrics-grammar-sidecar`：Schema v4 定义、脚本链（`sidecarlib.py` / `v4lib.py` 等）、契约文档、`golden-vectors.json`、`migrate_v3_to_v4.py`、`selftest.py`；
  - `skills/sakurauta-lyrics-workflow`：同步版本与中间产物说明；
  - Markdown 格式化与校验（`npm run format:md && npm run check:md`）。
- **曲库迁移与验证**：
  - 对 `F:\Music` 下存量合法 v3 `.suta` 执行离线迁移与全量双端校验。

### 排除范围
- 不改变 `.suta` 外层容器字段名（`schema`、`formatVersion: 1`、`audioSources`、`lrc`、`grammar`）；
- 不引入 gzip / zip 等二进制存储格式；
- 不自动修补原本已存在的 2 个结构损坏文件（`カノエラナ - イロドリ.suta`、`ナノ - SAVIOR OF SONG (feat. MY FIRST STORY).suta` 的 `surface-mismatch`），迁移脚本须显式报告并原样跳过，绝不静默丢弃或覆盖。

---

## 4. 验收标准

1. **协议与拒收行为**：
   - `SakuraUta` 与 `make-skills` 均只接受 `schemaVersion: 4`，v1 / v2 / v3 均明确返回 `unsupported-schema-version`；
   - 持久化 `.suta` 内不含 `grammar.lines`、`fingerprint`、`languageSpans` 与 `sourceSegments[].text`，且 `lrc` 为每行一条、`grammar` 为单行紧凑 JSON。
2. **运行时功能与展示零退化**：
   - 桌面端段落总览、段落详情、句子高亮、逐句试听、整段试听、重复提示（`repetitionGroups`）与时间轴编辑写回（保持半紧凑格式且 `ready` 态不受影响）100% 正常；
   - 修改内嵌 `lrc` 译文仍返回 `ready`；修改正文行返回 `unmatched`。
3. **双仓测试与门禁全绿**：
   - `make-skills`：`selftest.py` 与 `npm run check:md` 全部通过；
   - `SakuraUta`：`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:lyrics-grammar --generator-dir f:\make-skills\skills\lyrics-grammar-sidecar`、`pnpm --filter @okashi/desktop build` 全部通过。
4. **存量曲库无损迁移达标**：
   - `F:\Music\jp` 全部 1,311 份合法 `.suta`（以及其余合法子目录文件）成功无损迁移为 v4，原本 2 份 `invalid` 文件被安全跳过并记录；
   - 迁移后 `F:\Music\jp` 1,313 份总体积从 `101.02 MB` 降至 `~37 MB`（降幅 > 60%），且全量通过 APP 校验与 `validate.py` 校验。
