# ADR-0078: 歌词语法 Sidecar v3——纯内容无时间轴规范与全链路解耦

- **状态**：accepted（2026-11-26；2026-11-29 文件封装形态由 [ADR-0079](./0079-suta-lyric-study-bundle.md) 取代：独立 `.json` Sidecar 退场并合入 `.suta` 歌词学习包，本 ADR 规定的纯内容 Schema v3 `grammar` 结构与正文锚定规范原样保留）
- **相关**：ADR-0017（歌词文字 / 署名行）、ADR-0051（歌词语法 Sidecar v2）、ADR-0069（源文件时间轴编辑）、
  ADR-0073（内容重锚与生成解耦）、`CONTEXT.md` §歌词与播放

## 背景

ADR-0073 已将读取端的 `source.lrcProjectionHash` 降级为精确快路径，并在时间戳变化时按 NFC 正文做保序最大匹配（LCS）重锚。然而生产 Sidecar Schema v2 与外部生成链仍把时间轴深度耦合在契约内：

1. **持久化格式冗余与身份绑定**：v2 JSON 仍存储 `lines[].timeMs`、`lines[].endTimeMs`、`blocks[].startTimeMs`、`blocks[].endTimeMs`、`source.lrcFile`、`source.songId` 以及包含毫秒时间的 `source.lrcProjectionHash`；`lineId` 也由 `songId` 与 `timeMs` 派生。
2. **投影口径分叉与翻唱失配**：ADR-0073 决策 1 为兼容历史文件保留了 timed「标题 - 艺人」行（依靠 `timeMs == 0` 识别并生成 `b_meta` 块），与 ADR-0017 的歌词正文口径分裂；Cover 翻唱替换艺人名或调整时间轴时，都会破坏精确命中。
3. **写回例外与同步负担**：ADR-0069 决策 5 不得不在编辑 LRC 时间轴时同步重写 `.json` 并维护单独的撤销快照与部分成功态，违背 Sidecar 只读资产的初衷。
4. **外部生成链受时间轴污染**：`lyrics-grammar-sidecar` 仍围绕 `.lrc` 投影与 `translated.lrc` 运转，审计汇总脚本甚至按毫秒时间戳字典配对原文与译文，既无法脱离精确时间轴先生成分析，也在同时间戳多行场景下存在配对隐患。
5. **文档与实现分叉**：ADR-0073 决策 6 规定接受任意来源双语 LRC，但 `scaffold_draft.py` 已强要求 `blocks-plan.json`。

既然按歌词正文精确匹配的速度与可靠性已经完全满足产品要求，就应当彻底清除磁盘 JSON 与生成链中的时间轴耦合，把按歌词正文锚定升级为唯一的一级规范。

## 决策

### 1. Schema v3-only（彻底去时间轴、文件无关）

- `schemaVersion` 升为 `3`；应用端与外部生成器均只接受 Schema v3，不做 v2 双读、迁移读取或兼容层。遇到 v1 / v2 文件统一返回 `invalid/unsupported-schema-version` 并提示升级/重新生成。
- 提供纯确定性离线迁移脚本（`v2 → v3`）：无损剥离存量 v2 JSON 的时间轴、文件名、`songId` 与 `b_meta` 元数据块，重排 1-based `lineId` 并计算 `contentHash`，无需重跑 LLM 即可升级为 v3。
- 持久化 JSON 删除 `lines[].timeMs`、`lines[].endTimeMs`、`blocks[].startTimeMs`、`blocks[].endTimeMs`，以及 `source.lrcFile`、`source.songId`、`source.lrcProjectionHash`。
- `source` 收敛为纯内容元信息：`sourceLanguages`、`lineCount`、`contentHash`（仅覆盖 NFC 正文行序列的 SHA-256，不含时间戳、文件名或 `songId`）。
- `lines[].lineId` 改为简洁的 1-based 顺序标识（`l_001`、`l_002`…，按 `sourceOrder` 递增，满足 `ID_PATTERN`）；跨文件关联只认 NFC 正文文本与行序。同一份 `.json` 可直接复制到 Cover 翻唱的 `.lrc` 旁（同目录同 basename）并 100% 命中。

### 2. 按歌词正文精确锚定为唯一一级规范

- 读取端以当前 LRC 的 NFC 正文行序列与 Sidecar 的 `lines[].text` 做精确锚定：
  - 先走 $O(N)$ `contentHash` / 逐行相等快路径；
  - 不相等时回退到保序最大匹配（LCS），允许当前 LRC 多出未分析行，重复正文按顺序匹配，仍严禁模糊匹配。
- 主进程读取时按当前 LRC 在内存中注入运行时时间戳与块起止时间（供当前句高亮、播放跟随与整段/单句试听）；磁盘 JSON 保持纯内容只读，绝不自动改写。
- `GrammarAlignment` 收敛为 `full | partial`（加上顶层 `unmatched`）：移除 `exact` 与 `retimed` 区分；`full` 不显示任何顶部提示条（原唱与 Cover 一视同仁），仅 `partial` 提示「部分段落无法与当前歌词对齐，仅显示可用段落。」。
- 面板块列表改为按块首行的 `sourceOrder`（歌词文本顺序）排序，不再按注入后的 `startTimeMs` 排序，避免个别行时间微倒序导致段落顺序跳变。

### 3. 统一歌词正文口径，排除「标题 - 艺人」行与署名行

- 修订 ADR-0073 决策 1：语法投影与播放、索引、搜索统一采用 ADR-0017 的单一歌词正文口径，排除「标题 - 艺人」首行、署名行、空行与无时间戳标签。
- Sidecar 不再生成 `b_meta` 元数据块；Cover 翻唱更换艺人名称或增删标题行不影响全文匹配。

### 4. 废除源文件时间轴编辑的 Sidecar 写回例外

- 正式废除 ADR-0069 决策 5（以及 ADR-0051 的 2026-11-19 修订）：歌词元信息时间轴编辑保存时只原子写回 `.lrc`，不再读写、重投影或撤销回滚 `.json`。
- Sidecar 恢复 100% 绝对只读；移除“LRC 已更新、JSON 同步失败”的部分成功状态、重试入口与保存摘要中的 JSON 同步项。

### 5. `lyrics-grammar-sidecar` 全链路无时间轴化与上游交接

- 核心流水线（`verify_translation.py`、`scaffold_draft.py`、`audit_summary.py`、`prepare.py`、`finalize.py`、`validate_all.py`）完全脱离 `.lrc` 与时间戳，唯一标准输入为：
  1. 无时间轴的结构化双语文件 `<workdir>/bilingual-lyrics.json`（每行 `{ sourceOrder, text, translation }`，已按 ADR-0017 过滤标题行/署名行/空行，保留逐行独立译文）；
  2. 段落边界与整段译文 `<workdir>/blocks-plan.json`。
- `audit_summary.py` 按 `sourceOrder` 直接配对原文与译文，移除时间戳区间标题与按毫秒查表的译文映射。
- `sakurauta-lyrics-workflow` 中翻译与审校 Agent 继续读写清爽的纯文本 `.tmp.txt`；Stage 3 仲裁后、执行 `lrc_merge.py` 之前，由确定性脚本按纯正文行序导出 `<workdir>/bilingual-lyrics.json` 交给 `lyrics-grammar-sidecar`，不再绕道先 merge 回 `.lrc` 再冻结 `translated.lrc`。
- 保留薄 `.lrc` 适配层以支持外部已有双语 `.lrc`：确定性脚本剥离时间戳并按 ADR-0017 过滤后导出同一份 `bilingual-lyrics.json`；若 `<workdir>/blocks-plan.json` 不存在，由 Grammar Child 先基于 `bilingual-lyrics.json` 生成自然语义分段的 `blocks-plan.json`，再走完全相同的 `scaffold_draft.py` 流水线（绝不退回按固定行数机械切块），彻底修补 ADR-0073 决策 6 与旧实现的分叉。

## 被否决的方案

| 备选 | 否决理由 |
| --- | --- |
| 保留 Schema v2 并把时间轴字段改为可选 | 会破坏强契约，校验与读取路径长期保留分支复杂度。 |
| 升 Schema v3 后在 App 过渡期双读 v2/v3 | 有确定的无损 `v2 → v3` 离线脚本可转换存量文件，无需在产品代码里保留旧版逻辑。 |
| `lines[].lineId` 继续用 16 位 SHA-256 哈希串 | 行身份已由 NFC 正文与顺序承载，随机十六进制 ID 只会增加 Grammar Child 编写 `enrichment.json` 的抄写出错率与 token 成本。 |
| 仍保留 `exact` / `retimed` 提示区分 | 按歌词匹配既是一级规范，Cover 与时间调整后的原曲本来就该无感直接可用，不应对用户弹出类似降级补偿的提示。 |
| 让 `lyrics-translator` 直接读写 JSON 译文 | 会增加翻译与审校 Agent 的 JSON 转义负担与幻觉风险；由确定性脚本从 `.tmp.txt` 导出 `bilingual-lyrics.json` 更稳妥。 |
| 继续为「标题 - 艺人」行保留两套投影口径 | 标题行没有语法学习价值，且去掉时间轴后失去了 `timeMs == 0` 判据，还会让 Cover 翻唱首行失配。 |

## 后果

**正面：**

- Sidecar 成为真正的纯内容学习资产：与音频版本、时间轴偏移、文件名及 `songId` 解耦，Cover 翻唱可直接复用同一份分析。
- 彻底消除桌面端对 Sidecar 的唯一写回例外（ADR-0069 决策 5），Sidecar 回到 100% 只读，文件冲突与撤销链路大幅简化。
- `lyrics-grammar-sidecar` 全链路彻底告别时间戳干扰，可以在没有精确 LRC 时间轴时独立产出与审计语法分析，也消除了按毫秒查表配对译文的覆盖缺陷。
- `l_001` 顺序 ID 与无时间轴简洁契约显著降低了 Agent 编写 `enrichment.json` 的错误率与上下文占用。
- 语法投影与播放、索引、搜索完全统一为 ADR-0017 的单一歌词正文口径。

**代价 / 风险：**

- 存量 v2 生产 Sidecar 文件（以及测试夹具）需要通过确定性 `v2 → v3` 脚本统一转换，未转换的 v2 文件将被应用拒绝并提示升级。
- `lyrics-grammar-sidecar` 的契约、Schema、Python 工具链及桌面端 core / main / renderer 需同步升级，改动跨 `SakuraUta` 与 `make-skills` 两个仓库。
- 放弃 `b_meta` 元数据块后，含定时标题行的歌曲不再在段落解析顶部展示元数据块（标题与歌手信息由歌曲卡片与歌词元信息面板承担）。

**明确不做：**

- 不支持 Schema v1 / v2 双读或运行时自动改写磁盘旧文件。
- 不引入模糊相似度匹配或自动跨曲名搜索关联（发现入口仍为同目录同 basename 的 `.json`）。
- 不让翻译/审校 Agent 直接编辑结构化 JSON 译文文件。

## 验收锚点

- Schema v3 文件不含 `timeMs`、`endTimeMs`、`startTimeMs`、`lrcFile`、`songId`、`lrcProjectionHash` 与 `b_meta` 块；`lineId` 为 `l_001` 递增形式，`source.contentHash` 仅覆盖 NFC 正文行序列。
- 存量 v1 / v2 Sidecar 返回 `invalid/unsupported-schema-version`；经确定性 `v2 → v3` 转换脚本转换后无需重跑 LLM 即可读取为 `full`。
- 同正文、不同时间轴或不同艺人/文件名的 Cover `.lrc` 配对同 basename v3 `.json` 时，状态为 `ready` + `alignment: 'full'`，界面不显示重锚提示条，且高亮、跟随、块顺序（按 `sourceOrder`）与试听正常。
- 当前 LRC 插入未分析行或缺失部分行时，按保序 LCS 对齐：全部引用行匹配返回 `full`，仅部分块完整对齐返回 `partial` 并展示提示条，无块可用返回 `unmatched`。
- 歌词元信息面板编辑时间轴并保存时，只原子写回 `.lrc`，`.json` 字节逐字不变且无 JSON 同步状态或撤销快照；保存后段落解析仍可正常对齐并按新时间试听。
- `make-skills`：`lyrics-translator` → 确定性导出 `bilingual-lyrics.json` → `lyrics-grammar-sidecar` 全程无 `.lrc` 时间戳参与，且支持外部双语 `.lrc` 剥离后在 Grammar Child 补齐 `blocks-plan.json`；`selftest.py` 通过。
- `SakuraUta`：core tests、desktop tests、`pnpm check:lyrics-grammar`、`pnpm typecheck`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 全部通过。
