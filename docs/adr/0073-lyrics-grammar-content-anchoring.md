# ADR-0073: 歌词语法 Sidecar 内容重锚与生成解耦

- **状态**：accepted（2026-11-21；2026-11-26 由 ADR-0078 演进为 Schema v3 纯内容无时间轴规范）
- **相关**：ADR-0017（歌词文字 / 署名行）、ADR-0051（歌词语法 Sidecar v2）、
  ADR-0069（源文件时间轴编辑与时间戳重投影）、ADR-0078（Schema v3 纯内容无时间轴）

## 背景

生产 Sidecar 以 `source.lrcProjectionHash` 作为与当前 LRC 的唯一关联键。该 hash 覆盖正文顺序、
毫秒时间、同时间戳序号与 NFC 原文。任何时间戳变化都会让整份分析返回 `stale`，即使正文完全一致。

2026-11-21 的 `Agitato` 样本进一步暴露了投影口径分叉：App 的 `parseLrcWithStats` 剔除 timed
「标题 - 艺人」行，生成器 `parse_lrc_rows` 保留该行，导致 56 行 / `dea15f…` 对 57 行 /
`e0d641…`。这不是时间轴变化，也不是翻译流程中断造成的；它说明“整份 hash 相等”既不是必要的
内容匹配条件，也不足以保证两套实现同源。

Sidecar 不是歌词本身，而是一组带行级外键的注释：block、occurrence、phrase 都引用具体行。
直接用同名文件而不做内容匹配会把语法解释贴到错误句子上；但把整份 hash 当显示开关又会把
“同正文、不同时间轴/不同分发来源”的正常场景误判为不可用。

## 决策

### 1. 语法投影与显示投影分开口径

- 语法投影保留 timed「标题 - 艺人」行，与生成器一致；署名行、空行、无时间戳标签仍排除。
- 播放、搜索、索引与滚动歌词继续按 ADR-0017 排除标题行与署名行。
- 语法投影中的标题行可以形成 metadata block，但不会被当作滚动歌词高亮。

### 2. hash 降级为快路径与 provenance

- `source.lrcProjectionHash` 继续存在，用于精确快路径、缓存身份与生成链 provenance。
- 它不再是消费者判断 Sidecar 是否可用的唯一门槛。
- 生成链中的 `translated.lrc` / `translation-manifest.json` hash 只绑定审计快照，不绑定
  最终分发文件。

### 3. 正文内容重锚

读取端在精确 hash 不匹配时，按 NFC 正文文本做保序最大匹配（LCS）：

- 忽略时间戳；
- 当前 LRC 允许比 Sidecar 多出未分析行；
- 重复正文按顺序匹配，不按时间戳或数组下标硬贴；
- 不做模糊匹配。

对齐结果：

- 全部分析行匹配：`ready` + `retimed`；
- 部分分析行匹配：只保留所有引用行都能完整对齐的块，`ready` + `partial`；
- 一个块都无法保留：`unmatched`。

重锚后的行 ID、时间、块起止与全部 sourceSegments 在内存中重建；语义字段不改。

### 4. 非单调块时间

- 块的 `lineIds` 仍必须按 `sourceOrder` 单调。
- 成员行 `timeMs` 允许非单调；块 `startTimeMs` / `endTimeMs` 取成员行最小/最大。
- App 与 Python 验证器同步放宽该检查；`retimeGrammarAnalysisForTimelineEdit` 不再因块内时间倒序拒绝。

### 5. 读时只内存，写回受控

- 读取 Sidecar 时只生成内存中的重锚分析，不自动改写用户 JSON。
- 源文件时间轴保存仍可写回时间戳-only 重投影；只有 Sidecar 覆盖当前完整正文行时才写回。
- `partial` 或存在未覆盖额外行时保留旧 JSON，由下次读取重锚。

### 6. 生成链与翻译解耦

- `lyrics-grammar-sidecar` 接受任意来源的已验收双语 LRC，不要求先运行 `lyrics-translator`。
- 已有可接受双语 LRC 时进入 grammar-only 模式，从 source projection 开始。
- 没有双语 LRC 时停止并提示先翻译；不凭空生成 learner-facing 语义。
- `lyrics-translator` 仍是默认翻译实现，但不是 Sidecar 的运行时依赖。

### 7. 兼容策略

- 现有含 timed 标题行的 Sidecar 在 App 修正投影后直接 `exact`，无需重生成。
- 时间戳不同的 Sidecar 读取时 `retimed`，文件不变。
- 正文部分不同的 Sidecar 进入 `partial` / `unmatched`，不强行贴附。
- 不引入 Schema v3，不改变行 ID 生成公式。

## 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| 完全删除校验，同名 JSON 直接用 | 同名只解决发现，不解决行级引用完整性；正文改动会把语法贴到错误行。 |
| 让生成器改排除 timed 标题行 | 所有已有含标题行的 Sidecar 都要重生成，分发文件也会整批失效；App 与生成器应对齐为保留。 |
| 读取时自动改写 JSON | 读路径偷偷改用户资产，社区分发文件会在不知情时被改写，也会制造文件冲突。 |
| 只放宽 hash、不重算行 ID/引用 | Sidecar 的 lineId 含时间；不重算会产生悬空引用或错误高亮。 |
| 改用模糊相似度匹配 | 语义注释对错位零容忍；模糊匹配会把“相似但不同”的句子当成同一行。 |
| 立即上 Schema v3 纯内容行身份 | 迁移很大，且仍解决不了正文改写；先以内存重锚获得兼容性与可逆性。 |

## 后果

**正面：**

- 同正文、不同时间轴/不同分发来源的 Sidecar 继续可用，不再整份过期。
- Agitato 这类标题行口径分叉一次性修复，现有 JSON 无需重生成。
- 用户时间轴校准不再因块内时间倒序整份失败。
- 生成端可以复用已有双语 LRC，减少对翻译 Skill 的硬耦合。
- 读取路径不产生隐式写入，用户文件和社区分发文件保持可控。

**代价 / 风险：**

- 正文改写会退化为 `partial` / `unmatched`；这是有意的安全降级。
- 额外当前行没有 sidecar 语言标注时，重锚使用主源语言；混语种额外行可能缺少 languageSpans。
- 行身份仍含时间，每次时间变化都需要内存重算行 ID 与引用。
- 未覆盖额外行的 Sidecar 不写回；时间轴保存只保存 LRC，读取时再重锚。

## 验收锚点

- 带 timed 标题行的 LRC + 现有 Sidecar：`ready/exact`。
- 仅改时间戳：`ready/retimed`，Sidecar 文件字节不变。
- 当前多出未分析行：引用行全部匹配时 `ready/retimed`；插入在块中间破坏连续跨行时降级。
- 缺失引用行：只保留可对齐块，`ready/partial`；无块保留时 `unmatched`。
- 正文改写不强行贴附。
- 块内时间倒序、sourceOrder 单调：校验通过，时间轴保存写回成功。
- `pnpm check:lyrics-grammar`、core tests、renderer tests、desktop build、Skill selftest 通过。
