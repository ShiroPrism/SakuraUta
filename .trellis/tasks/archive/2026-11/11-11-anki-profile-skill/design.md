# Design — make-skills Anki profile 生成 skill

> 2026-11-11 用户取消：skill 与外部 JSON Schema 不再需要，目录已删除；本任务归档。下文内容为历史设计。

## 1. 职责边界

- 这是**开发/社区工具**，不是 SakuraUta 运行时依赖。
- 应用永远不调用 LLM；skill 生成的是静态 `profile.json`，由用户导入、应用再校验。
- skill 对 Anki 只读；不建模型、不改模板/CSS、不写笔记。

## 2. 创建方式（skill-creator）

- 主代理新建 `trellis-implement` 子代理（若不可用则 `general-purpose`），提示词第一行 `Active task: .trellis/tasks/11-11-anki-profile-skill`。
- 子代理第一步：`Skill(skill-creator)`，读取其规范；随后按规范创建 skill，不得手写目录/frontmatter。
- 子代理文件集仅限 `F:\make-skills` 新 skill 目录；不修改 SakuraUta；不 commit。
- 主代理复核实际文件/diff，运行 skill 的自测，并用应用 validator 校验产物。

## 3. Skill 结构（由 skill-creator 决定具体布局）

建议包含：
- `SKILL.md`：触发条件、输入、步骤、只读约束、证据/置信度、输出、失败处理。
- `scripts/collect.mjs`（或 Python）：确定性读取 AnkiConnect 并输出原始快照（`snapshot.json`）。
- `scripts/analyze.mjs`：从快照推断角色/槽位/过滤器/CSS，输出 draft + analysis。
- `scripts/validate.mjs`：用 vendored schema 校验；可选对比 SakuraUta 仓库 schema。
- `assets/ankiProfile.schema.json`：schema 副本（带来源/版本说明）。
- `assets/examples/`：5mdld 与对比模型的 fixture/golden。
- `README` 或 `references/`：证据报告格式、人工复核清单。

具体文件名/布局以 skill-creator 规范为准；以上只是职责分解。

## 4. 输入/输出

输入：
```json
{
  "ankiConnectUrl": "http://localhost:8765",
  "modelName": "eggrolls-JLPT10k-v3.5",
  "deckName": "eggrolls-JLPT10k-v3.5::3-N3",
  "sampleNotes": 3,
  "outputDir": "F:/make-skills/<skill>/out"
}
```

输出：
- `profile.json`：`AnkiNoteTypeProfile` draft，`source.generatedBy='skill'`。
- `evidence.md`：字段列表、模板过滤器命中、CSS 选择器、样例字段值（截断/脱敏）。
- `analysis.json`：每个角色的置信度、未解决角色、warnings（如 `{{text:}}` 会剥 HTML、`{{cloze:}}` unsupported、字段不在模板）。
- 不写 Anki。

## 5. 采集（只读）

AnkiConnect actions：
`version`、`deckNames`、`modelNames`、`modelFieldNames`、`modelFieldsOnTemplates`、`modelTemplates`、`modelStyling`、`findNotes`、`notesInfo`。

安全：
- 禁止写 action；脚本中不出现 `createModel`/`updateModel*`/`addNote`/`delete*`。
- `notesInfo` 只取用户指定/少量样例；证据中截断长值。
- 无网络下载；只访问用户给定的 AnkiConnect URL。

## 6. 分析规则

- 角色推断优先级：
  1. 字段名精确/规范化匹配（word/vocab/expression/单词/単語；reading/furigana/kana/読み；sentence/example/context/例句；translation/meaning/def/訳/释义；audio/sound）。
  2. 模板使用位置：`modelFieldsOnTemplates` 中出现在问题面的字段优先作为 word/sentence。
  3. 样例值：日文/假名/中文释义/`[sound:]` 等启发式。
- 槽位：字段名匹配 `(Sent|Sentence|Example|Context).*(\d+)`，按数字分组；`SentKanjiN`/`SentFuriganaN`/`SentDefSCN`/`SentAudioN` 成组。
- 高亮：
  - 模板含 `{{furigana:...}}` → `syntax: 'anki-furigana'`；
  - 字段含 `<ruby>` 或模板未用 furigana 但需要注音 → `html-ruby`；
  - 只有纯文本 → `bold`；
  - `{{text:...}}` → warning，`syntax:'none'` 或 `bold` 仅结构；
  - `{{cloze:...}}` → unsupported，draft 标记。
- CSS：查找 `b`/`strong` 的颜色/字重规则；若被重置/无色 → warning。
- 置信度：每个角色 high/medium/low；low/未命中列入 `unresolvedRoles`，不写入 profile 或写入空。
- `match.requiredFields`：取推断出的必填角色字段；`match.modelName` 用模型名转义正则。
- `duplicate`：默认 `skip`；若检测到多槽，提示可设 `append`，但不自动假定。
- `defaultDeck`：用户给的 deck；否则第一个匹配的 deck；不猜父/子牌组关系。

## 7. 校验

- vendored schema 与 SakuraUta 的 `apps/desktop/src/shared/ankiProfile.schema.json` 同版本；skill 输出前校验。
- 若本地存在 SakuraUta 仓库，脚本可对比两份 schema 的 hash/版本；不一致则警告。
- 应用导入时二次校验；skill 的 `profile.json` 只是 draft。

## 8. Golden / 测试

- `assets/examples/5mdld/`：从当前 5mdld 模板/样例字段构造 fixture；期望 profile 与内置 profile 等价（允许 `source`/`defaultDeck` 差异）。
- `assets/examples/contrast/`：一个字段完全不同的模型（例如 `Word/Sentence/Translation/SentenceAudio`），期望角色正确、无硬猜。
- `scripts/test.mjs`：跑 fixture → 分析 → schema 校验 → 对比 golden；CI 不依赖真实 Anki。
- SKILL.md 提供真实 Anki 手动验证步骤：安装 5mdld → 运行 skill → 导入应用 → 制卡检查高亮 → 清理临时牌组。

## 9. 失败处理

- AnkiConnect 不可达：明确提示启动 Anki/安装插件，不重试写操作。
- 模型不存在：列出 `modelNames` 候选，不创建。
- 角色无法确定：输出 unresolved + 证据，要求用户手动补充；不编造字段。
- schema 版本不符：拒绝输出或标记 draft invalid。

## 10. 与应用的契约

- skill 产出的 `profile.json` 必须符合 `schemaVersion: 1`。
- 应用不自动读取 skill 输出目录；用户通过设置页导入。
- skill 不依赖应用运行；应用不依赖 skill。
- 5mdld 内置 profile 可作为 golden，但 skill 不修改它。
