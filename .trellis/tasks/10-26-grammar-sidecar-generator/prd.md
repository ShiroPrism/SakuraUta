# 歌词语法 Sidecar：外部生成 Skill 与样例契约

## Goal

定义一套**应用外、用户手动执行**的工作流：在保持现有 `lyrics-translator` 翻译行为不变的前提下，生成与本地 LRC 同目录同 basename 的歌词语法分析 JSON。

## Requirements

- 输入只接受本地 `.lrc`；不接受 `.ass` / `.srt` / 远程曲目。
- 翻译由现有 `lyrics-translator` 完成，逐行译文留在 LRC；本工作流不产生第二套逐行译文。
- 语法分析只针对同时间戳第 1 条原文行。
- 输出路径必须是 `dirname(lrc) / basename(lrc, '.lrc') + '.json'`。
- 输出 JSON 必须通过 v1 Schema。
- 每条原文行都必须由分析投影覆盖；译文行不进入分析。
- 允许一行属于多个 block；phrase 可跨行。
- JSON 标签使用命名空间；不硬编码日语专用字段。
- 允许整块学习释义，不允许逐行译文。
- 内容按纯文本/结构化字段表达，不允许内嵌 HTML。
- 每个 block 必须至少引用一个正文 `lineId`；每个 phrase 的 `blockIds` 必须非空，且 source segment 必须对应正文行。
- 生成流程必须区分“翻译验收”和“语义分析”，翻译文件验收后冻结。
- 子 Agent / 独立执行不可用时必须明确失败，不得静默变成同上下文 inline 正式生成。
- 不修改现有 `lyrics-translator` 的核心翻译规则。

## Acceptance Criteria

- [ ] 用一组日语跨行夹具演示：LRC 翻译、Sidecar 生成、Schema 校验、离线引用校验完整通过。
- [ ] 仅修改 LRC 译文时，Sidecar 的 `lrcProjectionHash` 不变。
- [ ] 修改原文行或时间轴时，校验器明确报 `stale`。
- [ ] 同一句重复出现时，`lineId` 不冲突。
- [ ] 一行属于多个 block 的样例合法。
- [ ] 每个 block、phrase 与 grammar note 的引用都能解析到现存实体。
- [ ] phrase 跨 2–3 行、以及 emoji / 组合字符的 code point 范围样例合法。
- [ ] 至少提供 ja / ko / zh / en 四个最小样例。
- [ ] 生成器不写 SakuraUta 数据库、不调用应用内部 API。
- [ ] 现有翻译 Skill 行为零修改。

## Notes

- 生成器是独立交付物；它可以在 `make-skills` 仓库实现，不必作为 SakuraUta 运行时依赖。
- 正式的 Skill 文件创建不属于本规划任务；需另获实施授权。
