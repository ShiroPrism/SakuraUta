# 歌词语法工作流：拆分主 Skill 与双子 Skill

## Goal

在 `make-skills` 中提供可由用户触发的 SakuraUta 歌词语义分析主 Skill，由它显式编排两个子 Skill：一个复用现有 `lyrics-translator` 完成并验收逐行翻译，另一个在独立上下文生成语法分析草稿。最终 JSON 仍由确定性脚本校验和写入，且不得改动已验收译文。

## Requirements

- 新增主 Skill；它是用户入口，不内嵌另一套翻译或语法分析实现。主 Skill 负责输入检查、阶段顺序、子任务交付验收、失败停止与最终交付摘要。
- 新增“翻译子 Skill”：只封装现有 `lyrics-translator` 的调用和翻译交付验收。`lyrics-translator` 本身必须字节级不变。
- 新增“语法子 Skill”：只读取原始 LRC、冻结译文、源投影与指令，生成 `semantic-draft.json`；不修改译文、不写生产 JSON、不承担确定性校验。
- 翻译和语法分析必须各自在**独立上下文**中运行。加载 Skill 指令本身不等于独立上下文；不得把同上下文 inline 生成伪装成子 Agent。
- 主 Skill 必须定义可执行的 Harness 能力探测与失败规则：支持原生 subagent 时显式委派；支持独立 CLI 会话时用 CLI；没有隔离能力时明确拒绝正式生成。
- 主 Skill、翻译子 Skill、语法子 Skill 之间使用文件交接，不依赖隐藏的会话记忆。工作目录与最终 Sidecar 的约定必须固定且可审计。
- 输入只接受本地 `.lrc`。不接受视频、字幕或远程曲目。
- LRC 是逐行译文唯一真源；Sidecar 不得保存第二套逐行译文。
- 翻译验收后必须冻结：记录冻结文件摘要，语法阶段前后都不能修改已验收 LRC；任何变更都使工作流停止。
- 语义分析阶段必须保留源行物理顺序、时间轴、同时间戳正文规则、NFC 文本与 Unicode code point 范围。
- 结构必须语言无关。语言专属概念放在命名空间标签或扩展字段，不得新增日语专用顶层字段。
- 确定性脚本负责格式、Schema、引用、原文匹配、字符范围、冻结摘要、原子写入和文件冲突；语义块边界、语法解释、关系与释义由分析子 Agent 或人工判断。
- 现有 `lyrics-grammar-sidecar` 的校验器、Schema、夹具与 golden vectors 应被复用或原样保留，不能复制第二份规则。
- 主 Skill 必须提供清晰的使用入口和分阶段产物，使用户能只重跑失败阶段，而不必重写已验收翻译。
- 更新 `make-skills` README，说明主 Skill 的发现路径、两个子 Skill 的关系、独立上下文限制与验证命令。
- 不修改 SakuraUta 应用代码；本次工作只落在 `make-skills`，除非只读验证暴露出必须由应用侧另行处理的契约缺陷。
- 不新增运行时依赖，不引入 NLP/句法解析引擎，不修改既有 `lyrics-translator` 的翻译规则。

## Acceptance Criteria

- [ ] `make-skills/skills` 下存在可识别的主 Skill，其名称和描述明确说明它是 SakuraUta 歌词翻译+语法分析入口。
- [ ] 主 Skill 明确引用两个子 Skill，并在流程中先后调用它们；不能只在一段说明里提及。
- [ ] 两个子 Skill 各自拥有独立、可检查的输入输出契约和最小使用示例。
- [ ] `lyrics-translator` 与基线的 `git diff --exit-code -- skills/lyrics-translator` 为零。
- [ ] 翻译阶段验收后生成冻结摘要；修改冻结 LRC 会被脚本拒绝。
- [ ] 语法阶段缺少独立上下文证据时明确失败，不能在同上下文生成正式草稿。
- [ ] 语法子 Skill 只产出草稿；最终同名 JSON 只能由确定性 finalizer 生成。
- [ ] 现有生成器 selftest、Schema、四语言/edge/stale/invalid 夹具仍通过；如新增编排测试，全部环境无关且仅用临时目录。
- [ ] 验证说明可从仓库根按 README 命令复现，且不依赖个人绝对路径、真实曲库或网络。
- [ ] README 能指导用户找到主 Skill，并说明两个子 Skill 的边界及“无独立上下文即拒绝”的行为。
- [ ] 文档明确：主 Skill 是编排层，不会在父上下文内重写翻译；生产 JSON 与已验收 LRC 分开写入。

## Implementation Record

- Main workflow: `make-skills` commit `2765d4c`
  (`feat(skills): split SakuraUta lyrics workflow into orchestrator and children`).
- Deterministic generator from the preceding commit `0ae824f` remains unchanged
  and is reused.
- `skills/lyrics-translator` is byte-for-byte unchanged.

## Notes

- 本次是复核后的结构补缺：此前仅有 `lyrics-grammar-sidecar`，其内部把翻译与语法分析串成一个 Skill，没有用户要求的主入口与两个独立子 Skill。
- `make-skills` 当前是单仓库，不提供自动安装或运行期依赖；Skill 是 Markdown 指令与离线脚本的组合。
- Codex 的 Skill 不会自动为每个 Skill 文件创建独立上下文。显式 subagent 是当前可用路径；CLI 会话是备选路径。主 Skill 必须让调用者明确选择或探测。
- 历史 `lyrics-grammar-sidecar` 生成器已有的 Schema、validator、finalizer、投影规则和冻结规则属于可复用资产，设计阶段先判断是保留为底层生成器、重命名，还是作为语法子 Skill 的实现依赖；不能为了目录好看复制代码。
- 本次不实现 SakuraUta UI，也不要求真实模型质量评分；重点是编排契约、隔离失败策略和可回归验证。
- 已确认主 Skill 名为 `sakurauta-lyrics-workflow`。现有 `lyrics-grammar-sidecar` 保留为底层生成器/校验资产，不作为总入口。
