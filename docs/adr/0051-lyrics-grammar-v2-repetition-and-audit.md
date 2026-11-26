# ADR-0051: 歌词语法 Sidecar v2——重复片段复用与独立语义审计

- 状态：已接受（2026-10-30）· 修订（2026-11-19）：sidecar 时间戳-only 重投影例外见 ADR-0069 · 修订（2026-11-26）：Schema v3 纯内容无时间轴规范与废除写回例外见 ADR-0078
- 相关：ADR-0017（歌词文字判定）· ADR-0033（歌词展示文本）· ADR-0039（架构收口）· ADR-0078（Schema v3 纯内容无时间轴）· `CONTEXT.md` §歌词与播放

## 背景

歌词语法分析 Sidecar v1 以“块 + phrase + blockIds”描述学习内容。它能表达一条 phrase 属于多个块，却不能让同一段副歌在多个出现位置共享同一份规范语义：每个出现位置仍要复制 `sourceSegments`，note scope 只能指向单个 block，块级 `meaning` 也只能是独立字符串。实际产物中，`ときめきエモーション` 的旧第 4 段与旧第 8 段前 8 句原文和已验收译文完全相同，但旧第 8 段缺失了旧第 4 段已有的 phrase、note、relation；同时块级 `meaning` 出现“最后的高潮”“完全释放”等原文未表达的编辑性扩写。v2 分析把三次副歌拆为共享 core 与各自 tail，因此“第 4/8 段”在产品中的块序号会按新边界重新编号。

只靠提示词要求 Agent “记得复用”无法解决问题：没有可校验的复用边界，也没有区分“共享语义”和“本 occurrence 的语境变化”的结构。确定性 validator 又不判断语义质量，因此结构合法不等于内容忠实。

产品当前没有外部用户依赖既有 Sidecar，可以停止 v1 支持而不承担迁移成本。

## 决策

### 1. Schema v2 只接受 canonical entity + occurrence

Sidecar 的 `schemaVersion` 固定为 `2`。canonical phrase、meaning unit 与 repetition group 各只有一份；每次出现由一个 occurrence 绑定具体 block 和 Unicode code-point source span。出现位置不得复制并独立漂移 canonical 正文。

`meaning` 不再是独立字符串，而是有序 meaning-unit occurrence parts 的合成。这样同一副歌的共享释义只有一份，变化尾部必须新增自己的 meaning unit。

### 2. 重复复用只基于精确片段

重复发现由外部生成 Skill 的确定性工具完成，桌面端不重复实现。比较前移除行边界字符、执行 NFC，但保留内部空白；只接受至少 8 个 Unicode code point 的精确最长连续片段。不得使用模糊相似度。

若一个 phrase 或 meaning-unit occurrence 完全落在 repetition occurrence 内，则 repetition group 的每个成员都必须在相同 canonical offset 拥有对应 occurrence。缺失或偏移不同都 fail closed。

### 3. 上下文变化必须显式覆盖

occurrence 可用 `semanticOverride` 改变 role、labels、explanation、gloss、notes、alternatives 或 meaning text，但必须带非空 reason 并经过语义审计。没有 override 时，所有 occurrence 使用 canonical 正文。

### 4. `meaning` 是忠实整段合成

`meaning` 以冻结的 `translated.lrc` 为翻译依据，允许合并、压缩和局部重组，不得新增人物、动机、场景、关系、强度词、编辑性评论或元叙事。它仍不是第二套逐行翻译，LRC 始终是逐行译文唯一权威。

### 5. 语义质量由不同 fresh child 审计

grammar child 只写 `semantic-draft.json`；确定性 prepare 写出 `analysis-candidate.json` 及 hash；不同 transcript 的 audit child 只写 `semantic-audit.json`。审计必须覆盖 candidate 的全部 block 与 meaning-unit ID，发现 error 即阻止 finalize。

grammar proof 与 audit proof 的 `childTranscriptId` 必须不同，分别绑定 draft 与 audit report 的真实 SHA-256；finalizer 再校验 candidate hash 和完整链。只允许确定性 finalizer 写生产 JSON。

### 6. 应用端 v2-only

`@okashi/core`、main reader 与 renderer 只接受 Schema v2。v1 返回 `invalid/unsupported-schema-version` 并提示重新生成；不做双读、迁移或兼容层。无效/旧版 Sidecar 仍不阻断歌词、译文与播放。

### 7. 复用提示只在 block 层级

总览元信息显示 `共用 N 行`；详情头显示“与第 N 段共用 M 行”或“与其他 K 段共用 M 行”。不对 phrase、note、relation 逐项加“复用”徽标。共享提示不改变当前行、试听、重叠、跟随、焦点与阅读布局。

## 被否决的替代方案

| 备选 | 否决理由 |
| --- | --- |
| 继续 v1，由 Agent 复制共享数据 | 多份真相会漂移；这次产物已证明缺失与重新解读都会发生 |
| 仅改提示词，不升级 Schema | 没有可校验的继承边界，无法可靠 fail closed |
| 模糊/相似度匹配副歌 | 会把“相似但语义不同”的片段错误合并；变化尾部无法可靠重析 |
| 双读 v1/v2 | 当前无存量用户；双读会长期保留两套语义模型与迁移债务 |
| 在桌面端重复实现重复发现 | 制造第二份真相，生成与展示可能分叉 |
| 让 grammar child 自审 | 同一上下文会延续自己的误读，无法形成独立质量门禁 |
| 逐项显示复用徽标 | 详情页噪声过高；复用是块级事实，不是每个语法条目的状态 |

## 后果

**正面**：重复副歌只有一份规范分析；变化尾部必须显式建模；语义扩写有独立门禁；应用端不再维护 v1 语义；块级共享关系对用户可见但不干扰阅读。

**代价 / 风险**：Schema 与生成链路显著变复杂；精确匹配会漏掉近似重复，这些内容必须重新分析；语义审计仍依赖 Agent 判断，但由独立 transcript、哈希链、reviewed-ID 全覆盖和 fail-closed 约束；v1 文件全部失效，需要重新生成。

## 验证

- `make-skills`：`python skills\lyrics-grammar-sidecar\scripts\selftest.py`，translator 字节级不变。
- `SakuraUta`：`pnpm check:lyrics-grammar --generator-dir F:/make-skills/skills/lyrics-grammar-sidecar`、core tests、`pnpm check:renderer`、`pnpm typecheck`、`pnpm check:architecture`、desktop build。
- 真实 `ときめきエモーション` v2 文件必须通过 prepare、独立 audit、finalize 与 validate_all。
- 实机验证共享 core 的块级提示、当前行、试听、窄/宽布局和亮/暗主题；具体块序号以 v2 分析块顺序为准。

## 修订记录

- 2026-10-30：初始决策；v1 明确退出，不设计迁移。
- 2026-11-19：新增严格限定的写入例外——源文件时间轴编辑后的时间戳-only 重投影，见
  ADR-0069。sidecar 的语义内容仍不可由应用生成、修复或改写。
- 2026-11-26：演进为 Schema v3-only 纯内容无时间轴规范（ADR-0078），同时废除 ADR-0069 的时间轴写回例外；
  Sidecar 恢复 100% 只读，外部生成链脱离 `.lrc` 与时间戳运转。
