# Anki 笔记类型 profile 引擎与导入导出

> 2026-11-11 收口：用户确认删除设置页的 profile 导入/导出与 imported profile 列表；profile 只保留内置 + 实时生成的自定义映射；外部 JSON Schema 与 make-skills skill 已取消。下文导入/导出/JSON Schema 验收项作废。

## Goal

定义语言中立的 `AnkiNoteTypeProfile` JSON 契约，内置 5mdld profile；实现自动发现、字段映射、只读模板校验、重复/追加/同步策略、JSON 导入导出与设置页 UI，让不适用 5mdld 的卡组也能通过“选笔记类型 + 映射字段”接入。

## Requirements

1. Schema / 契约
   - `schemaVersion: 1`、`kind: 'anki-note-type-profile'`、`id`、`displayName`、`language?`、`match?`、`defaultDeck?`、`roles`、`highlight?`、`append?`、`duplicate?`、`tags?`、`source?`。
   - 角色：`word`、`wordReading`、`sentence`、`sentenceReading`、`sentenceTranslation`、`sentenceAudio`、`wordAudio?`、`image?`、`notes?`；`word` 与 `sentence` 必填。
   - 角色支持 `field` 或 `fields[]`（多槽）；`append.slots` 必须与数组长度一致。
   - 只存意图；不存完整模板 HTML/CSS。
   - JSON Schema 文件供外部 skill/工具读取；应用 validator 与 schema 同源。
2. 内置 profile
   - 5mdld profile 使用同一 schema；`match.requiredFields` + 名称正则；不写死 v3.5。
3. 发现与匹配
   - `modelNames` + `modelFieldNames` 匹配；版本高者优先；override 必须精确存在；缺失不创建模型。
4. 只读校验
   - `modelFieldsOnTemplates`：字段是否在卡片上。
   - `modelTemplates`：`{{text:}}` 剥 HTML、`{{cloze:}}` 不支持、`{{furigana:}}` 允许注音语法。
   - `modelStyling`：`<b>/<strong>` 是否可能被重置/无色；只提示，不改。
   - 字段漂移、槽位不一致、音频字段不在卡片上 → warning / 要求手动映射。
5. 写入引擎
   - 按角色组装字段；支持 `anki-furigana` / `html-ruby` / `bold` / `none` 高亮策略。
   - 重复策略：`append` / `skip` / `allow`；5mdld 默认 append，通用默认 skip（可改 allow），不自动 append。
   - 可选添加后 `sync`（默认关，失败只 warning）。
   - 固定 `okashi` 标签 + 可选额外标签。
6. 设置页
   - Anki 区常显：profile 下拉、导入/导出/删除、牌组下拉、笔记类型下拉、字段映射、校验摘要、额外标签、同步 toggle。
   - 自动发现 + 手动映射为主；JSON 导入/导出为辅；可把当前映射导出为 profile。
   - 弹窗不加第二套配置入口。
7. 存储与安全
   - profile 与当前映射存 localStorage（与现有 Anki 设置同源）；导入/导出走文件选择；不远程下载。
   - profile 仅数据；字段名精确匹配实时模型；不执行 HTML/CSS/JS。
   - 不调用 `createModel` / `updateModelTemplates` / `updateModelStyling`。
8. 多语言
   - 角色语言中立；`language` 仅元数据；当前运行时只支持日语制卡；其他语言明确降级提示。

## Acceptance Criteria

- [ ] 内置 5mdld profile 与 A 的 5mdld 行为一致（新建/追加/高亮/警告不回归）。
- [ ] 导入一个字段不同的通用 profile（例如 `Word/Sentence/Translation/SentenceAudio`），能写入并让模板显示；音频字段 `[sound:]` 正常。
- [ ] 字段重命名/缺失时给出 warning 与未解决角色；不静默写错。
- [ ] 导入非法 JSON、未知 `schemaVersion`、缺必填角色时明确报错。
- [ ] 当前映射导出 → 重新导入 → 生效配置等价。
- [ ] 设置页 UI 在 Anki 离线时可用手填/提示，不崩溃；profile 列表可切换/删除。
- [ ] 无 `createModel`/`updateModel*` 调用；不修改用户模板/CSS/字段。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 通过。
- [ ] 真实 Anki E2E：5mdld 回归 + 一个临时自定义笔记类型写入；导入/导出 round-trip；清理。
- [ ] ADR + `CONTEXT.md` 术语 + `change-log` 新版本文件。

## Non-goals

- XML profile。
- 从 profile 创建/覆盖笔记类型、模板、CSS、字段结构。
- 自动填释义、单词音频、音调。
- Cloze 笔记类型支持（检测到 `{{cloze:}}` 时明确拒绝/提示）。
- 多语言分词/注音运行时。
- 云端 profile 市场/自动下载。

## Dependencies

- 依赖 A 完成：`SentFurigana` 注音/高亮、模型发现、字段写入经验。
- 先于 C：C 的 skill 依赖本任务冻结的 schema/validator。

## Evidence

- `.trellis/tasks/11-11-anki-profile-engine/research/ankiconnect-model-profile-apis.md`
- `.trellis/tasks/11-11-anki-profile-engine/research/current-anki-implementation.md`
