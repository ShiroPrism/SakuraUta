# Implement — make-skills Anki profile 生成 skill

> 2026-11-11 用户取消：skill 与外部 JSON Schema 不再需要，目录已删除；本任务归档。下文步骤作废。

## 0. 硬性前提

- B 已完成并冻结 `AnkiNoteTypeProfile` schema/validator 与内置 5mdld profile。
- **本任务必须新建子代理；子代理第一步必须调用 `Skill(skill-creator)`，按其规范创建 skill。不得手写 skill 结构。**
- 子代理只改 `F:\make-skills` 的新 skill 目录；不改 SakuraUta；不 commit。

## 1. 子代理提示词模板

```text
Active task: .trellis/tasks/11-11-anki-profile-skill

你是本任务的实施子代理。第一步必须调用 Skill(skill-creator)，阅读并遵循其规范，
在 F:\make-skills 新建 Anki note type profile 生成 skill。不得手写 skill 结构。

要求：
- 只读 AnkiConnect：version/deckNames/modelNames/modelFieldNames/modelFieldsOnTemplates/modelTemplates/modelStyling/findNotes/notesInfo。
- 禁止 addNote/updateNoteFields/createModel/updateModelTemplates/updateModelStyling/delete*。
- 输出 profile.json + evidence.md + analysis.json（置信度/未解决角色/warnings）。
- 用 SakuraUta 的 apps/desktop/src/shared/ankiProfile.schema.json 校验；skill 内 vendor 副本需注明来源/版本。
- golden：5mdld + 一个字段不同的对比模型；CI 不依赖真实 Anki。
- 遵守 F:\make-skills\AGENTS.md：每段一个物理行、npm run format:md、npm run check:md。
- 不修改 SakuraUta，不 commit，不写 Anki。
- 完成后报告实际创建的文件、运行过的命令与结果。
```

主代理派遣后要**复核实际文件/diff**，不能只信子代理总结。

## 2. 实施清单

- [ ] 确认 B 的 schema 文件与内置 profile 已落地；记录路径/commit。
- [ ] 新建子代理（`trellis-implement`；不可用则 `general-purpose`），使用上面的提示词。
- [ ] 子代理调用 `skill-creator` 并生成 skill。
- [ ] 主代理检查：
  - [ ] SKILL.md frontmatter/描述/触发条件符合 skill-creator 规范。
  - [ ] 只读 action 清单；无写 action。
  - [ ] 确定性采集/分析脚本 + schema 校验 + golden fixtures。
  - [ ] 5mdld golden 与内置 profile 等价（允许 source/defaultDeck 差异）。
  - [ ] 对比模型 golden 的未解决角色明确，无硬猜。
  - [ ] 输出 schema 校验通过。
- [ ] 主代理运行 skill 的 test/golden；必要时用真实 Anki 手动验证（用户同意，临时牌组，清理）。
- [ ] `cd F:/make-skills && npm run format:md && npm run check:md`。
- [ ] 记录证据到本任务目录；不修改 SakuraUta。

## 3. 验证

```bash
# SakuraUta 侧：schema/validator 单测（B 已提供）
pnpm --filter @okashi/desktop test

# make-skills 侧
cd F:/make-skills
npm run format:md
npm run check:md
```

手动验证（可选，用户同意）：
1. Anki 已导入 5mdld；运行 skill 生成 profile。
2. 在 SakuraUta 设置页导入 profile；制卡检查 `SentFurigana` 高亮。
3. 运行对比模型生成 draft，检查 unresolved 列表。
4. 清理临时牌组/笔记/媒体。

## 4. Review Gate

- [ ] 有证据表明子代理实际调用了 `skill-creator`（产物结构 + 子代理过程）。
- [ ] skill 在 5mdld 与对比模型上 golden 通过；应用 validator 接受产出。
- [ ] 无 Anki 写操作；无 SakuraUta 代码改动；无 commit。
- [ ] make-skills `format:md`/`check:md` 通过。
- [ ] 应用没有新增对 make-skills 的运行时/构建依赖。

## 5. 回滚

- 删除 `F:\make-skills` 新 skill 目录即可；不影响 SakuraUta。
- 若 schema 副本与 B 不一致，修正副本/版本说明，不修改应用 schema。
