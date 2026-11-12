# make-skills Anki profile 生成 skill

> 2026-11-11 用户取消：本 skill 不再需要；`F:\make-skills\skills\anki-note-type-profile` 已删除；外部 JSON Schema 与用户侧导入/导出逻辑一并移除。本任务作废并归档。

## Goal

在 `F:\make-skills` 新建一个 skill：由 Agent 读取 Anki 的笔记类型/字段/模板/CSS/样例笔记，生成符合 SakuraUta `AnkiNoteTypeProfile` schema 的 draft profile，并附证据、置信度与未解决角色。**新建子代理必须先调用 `skill-creator`，严格按其规范创建和自测，不得手写 skill 结构。**

## Requirements

1. 创建方式（硬性）
   - 必须新建子代理实施；子代理提示词第一行 `Active task: .trellis/tasks/11-11-anki-profile-skill`。
   - 子代理第一步必须调用 `Skill(skill-creator)`，阅读并遵循其规范；skill 的目录结构、frontmatter、说明、脚本/资产布局均按 skill-creator 的要求。
   - 不得绕过 skill-creator 手写 skill；不得在 SakuraUta 内实现该 skill。
2. 位置与格式
   - skill 位于 `F:\make-skills` 的新目录；遵守 `F:\make-skills\AGENTS.md`：每个自然段一个物理行、Prettier、`npm run format:md`、`npm run check:md`。
   - 不修改 SakuraUta 代码；不 commit。
3. 输入
   - AnkiConnect URL（默认 `http://localhost:8765`）。
   - 笔记类型名（必需）或从 `modelNames` 自动探测；可选 deck 名、样例 note 数、输出路径。
4. 只读采集
   - `version`、`deckNames`、`modelNames`、`modelFieldNames`、`modelFieldsOnTemplates`、`modelTemplates`、`modelStyling`、`findNotes`、`notesInfo`。
   - 禁止 `addNote`、`updateNoteFields`、`createModel`、`updateModelTemplates`、`updateModelStyling`、`delete*`。
5. 分析与输出
   - 推断角色：word / wordReading / sentence / sentenceReading / sentenceTranslation / sentenceAudio / wordAudio / image / notes。
   - 识别槽位（如 `SentKanji1..4`）、模板过滤器（`furigana:` / `kana:` / `kanji:` / `text:` / `cloze:`）、`<b>/<strong>` CSS、音频字段。
   - 输出 `profile.json`（draft，`schemaVersion: 1`）+ `evidence.md`（字段/模板/CSS/样例值证据）+ `analysis.json`（置信度、未解决角色、警告）。
   - 未解决角色明确列出，不硬猜；`{{cloze:}}` 模板标记 unsupported。
6. 校验
   - 用 SakuraUta 的 `ankiProfile.schema.json`/validator 校验；skill 内可 vendor 一份带 `schemaVersion` 的副本，但应用导入时仍会重新校验；提供 `schemaVersion` 比对说明。
   - 产出必须能被应用 validator 接受，或明确列出被拒绝的字段/角色。
7. 测试
   - golden：5mdld（应与内置 profile 等价或差异有解释）+ 一个字段完全不同的对比笔记类型（如 Lapis/Kaishi 或简单 `Word/Sentence/Translation/Audio` 模型）。
   - CI 不依赖真实 Anki：用 mock/录制 JSON fixture；SKILL.md 提供真实 Anki 手动验证步骤。
8. 边界
   - 不成为应用运行时依赖；应用不在运行时调用 LLM。
   - 不写 Anki、不建模型、不改 CSS/模板、不下载远程 profile。
   - skill 输出是静态草稿，用户/应用导入前必须校验。

## Acceptance Criteria

- [ ] 子代理实际调用了 `skill-creator`（可从子代理过程/产物结构核对），并按其规范生成 skill。
- [ ] `F:\make-skills` 下存在新 skill 目录，含 SKILL.md、确定性采集/分析脚本、schema 副本/校验、golden fixtures、证据模板。
- [ ] 对 5mdld 运行产出 profile 能被应用 validator 接受，角色/槽位/高亮策略与内置 profile 一致（或差异有书面解释）。
- [ ] 对对比笔记类型运行产出 draft，未解决角色明确；不硬猜。
- [ ] `npm run format:md` 与 `npm run check:md` 在 make-skills 通过。
- [ ] 全程无 Anki 写操作；无 SakuraUta 代码改动；无 commit。
- [ ] 主代理复核实际文件与 diff，运行 golden/校验，记录证据到本任务目录。

## Non-goals

- 应用运行时修改。
- `.apkg` 直接解析（可作为后续扩展；本次以 AnkiConnect 只读为主）。
- 自动创建/修改 Anki 笔记类型、模板、CSS。
- 云端 profile 市场/自动下载。
- 多语言运行时能力。

## Dependencies

- 依赖 B 冻结 `AnkiNoteTypeProfile` schema/validator 与内置 5mdld profile。
- 依赖 A 的 5mdld 字段/高亮结论（research）。
