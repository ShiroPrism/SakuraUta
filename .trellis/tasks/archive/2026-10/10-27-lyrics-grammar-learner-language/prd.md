# 歌词语法 Sidecar：约束 gloss 与学习文案语言

## Goal

让用户明确指定一次目标语言后，翻译与语法学习文案都使用该语言。语法子
Agent必须接收并遵守目标语言；`gloss`、块释义、解释、备注、不确定性与替代
理解不得自行漂移为英语。语言意图要写入 Sidecar 并可被确定性脚本验证，同时
不破坏 SakuraUta 对现有 v1 JSON 的读取。

## Requirements

- 主 Skill 必须在翻译和语法两个阶段传递同一个目标语言；语法子 Agent不得
  从英语示例或自身习惯自行选择解释语言。
- 所有学习者可见自由文本使用目标语言：
  `blocks[].meaning`、`phrases[].gloss`、`phrases[].explanation`、
  `phrases[].alternatives`、`relations[].explanation`、
  `grammarNotes[].explanation`、`uncertainties[].message`、
  `uncertainties[].alternatives`、`blocks[].notes`、`phrases[].notes`。
- `role`、`register`、`relation.type` 和标签 `namespace/key` 是稳定标识，
  不要求翻译；可选 `display` 使用目标语言。解释正文不得只写标识名。
- Sidecar 必须在现有 `extensions` 可扩展区内记录
  `learnerLanguage`，值与本次目标语言一致。不得新增 App 不认识的顶层字段。
- 草稿契约的示例与夹具不得再暗示英语 gloss 是默认值。中文目标夹具的 gloss
  必须为中文；其他语言夹具明确各自的学习者语言。
- finalizer 必须拒绝草稿与冻结目标语言不一致、或声明目标语言但可见文案明显
  仍是整段英语的情况。校验只做可确定、低误报的结构/语言一致性检查，不在脚本
  内实现完整语言识别或翻译质量判断。
- 旧 v1 JSON 缺少 `extensions.learnerLanguage` 时 SakuraUta 仍可读取；新工作流
  生成的 JSON 必须携带该字段。
- 现有 Schema、App 契约和 `lyrics-translator` 的核心翻译行为不得被破坏。
- 已有生成文件不做自动批量改写；如需修复，由用户明确重跑语法分析阶段。

## Acceptance Criteria

- [ ] 主 Skill 的语法阶段明确收到目标语言，并在委派提示中要求所有学习文案
      使用该语言。
- [ ] 草稿契约写明各自由文本字段的语言要求，示例中的中文目标语言不再出现
      英语 gloss。
- [ ] 中文目标夹具的所有 gloss/meaning/explanation 均为中文；四语言夹具各自
      声明一致的 learnerLanguage。
- [ ] finalizer 接受带匹配 `extensions.learnerLanguage` 的有效草稿。
- [ ] finalizer 拒绝 `learnerLanguage` 与工作流目标语言不一致的草稿。
- [ ] 英语目标仍可合法使用英语；不能把“禁止英语”写成全局规则。
- [ ] 现有 v1 无 `extensions` 的 Sidecar 仍通过 App Schema 读取。
- [ ] 语法 Skill selftest 全绿，并新增语言一致性正反例。
- [ ] `lyrics-translator` 零改动；两个仓库工作树最终干净。

## Notes

- Existing user files without `extensions.learnerLanguage` are legacy v1 and
  stay readable. To upgrade one, rerun only grammar analysis and finalization;
  do not rewrite its accepted LRC.

## Implementation Record

- The `make-skills` fix is pending commit in the current branch.
- The Sidecar selftest now has 31 tests, including language metadata, mismatched
  metadata, missing metadata, English-only gloss, English target, legacy v1,
  and finalizer rejection.
- A copied three-directory portability check still passes the sidecar selftest.
- SakuraUta core accepts both a legacy sidecar without extensions and a new
  sidecar with `learnerLanguage: zh-CN`.
