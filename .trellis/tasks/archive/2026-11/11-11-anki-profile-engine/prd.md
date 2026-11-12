# Anki 制卡正确性与笔记类型 profile 引擎

> 2026-11-11 收口：用户确认删除设置页的 profile 导入/导出，profile 只保留内置 + 实时生成的自定义映射；外部 JSON Schema 已删除，make-skills profile 生成 skill 已取消。profile 只作为应用内部契约；下文涉及用户导入/导出与 skill 的段落视为历史计划，不再执行。

## Goal

修复 5mdld 卡组制卡的目标词高亮与笔记类型发现；为“用户不使用 5mdld 卡组”的场景引入语言中立的 Anki 笔记类型 profile、通用字段映射、只读模板校验与 JSON 导入导出；并在 make-skills 新建一个由 `skill-creator` 规范创建、只读 AnkiConnect 的 profile 生成 skill。

## Source Requirements

1. 5mdld 路径必须正确：
   - 当前卡组仓库的笔记类型是 `eggrolls-JLPT10k-v3.5`；应用不得写死 `v3`，也不得在模型缺失时用上游名字自建伪模板。
   - 目标词必须在真实 Anki 背面高亮；高亮写进 `SentFuriganaN`（Anki 注音语法 + `<b>`），不是依赖模板运行期 `markWords()`。
   - 追加例句时同步更新 `SentFuriganaN`；不能只更新 `SentKanjiN`。
   - 目标词在选中例句中找不到时仍出卡，但返回非阻断警告。
   - 新词笔记的 `VocabDefSC`/`VocabPoS` 不静默留空：能拿到的词性写入，拿不到的释义给出提示。
2. 通用卡组适配：
   - 以“笔记类型 profile”描述角色映射与写入策略，profile 挂在笔记类型上，牌组只是 `defaultDeck`。
   - 5mdld 是第一个内置 profile；其他卡组由用户导入 JSON profile，或使用自动发现 + 手动映射。
   - 自动发现 + 手动映射是主路径；JSON 导入/导出是分享/高级路径；支持把当前映射导出为 profile。
   - profile 只存“意图”（语义角色、渲染/高亮/追加/重复策略、匹配规则），不复制完整模板/CSS；应用时以 Anki 实时模型为准。
   - 只读校验 `modelFieldsOnTemplates` / `modelTemplates` / `modelStyling`；不修改用户模板、CSS、字段结构。
   - 重复策略支持追加 / 跳过 / 允许；5mdld 默认追加，通用 profile 默认跳过或允许（不自动追加）。
   - 可选添加后同步、固定 `okashi` 标签 + 可选额外标签。
3. make-skills 生成 skill：
   - 在 `F:\make-skills` 新建 skill；创建它的**新建子代理必须先调用 `skill-creator`**，并严格按其规范实施，不得手写 skill 结构。
   - skill 只读 AnkiConnect，读取模型/字段/模板/CSS/样例笔记，产出 profile draft + 证据 + 置信度 + 未解决角色。
   - skill 用应用定义的 schema 校验；不写 Anki、不建模型、不改模板/CSS；不成为应用运行时依赖。
   - 至少在 5mdld 与一个字段完全不同的对比卡组上验证。
4. 多语言边界：
   - schema 语言中立（`word` / `wordReading` / `sentence` / `sentenceReading` / `sentenceTranslation` / `sentenceAudio`），不在角色名里写死 `furigana`。
   - 当前运行时仍只支持日语；其他语言 profile 只作为元数据/未来扩展，不承诺分词、注音、释义。

## Constraints

- JSON only；不引入 XML 原生格式。
- profile 是数据，不含可执行 HTML/CSS/JS；导入时按 schema 校验。
- 不自动创建笔记类型；不修改用户模板/CSS/字段结构；不远程下载 profile。
- 应用运行时不调用 LLM；LLM 只在 make-skills 的开发/社区工具链中生成静态 profile。
- 保持现有 Anki 不变量：业务通道 HTTP-only、`storeMediaFile` 实际文件名、切片/电平所听即得、真实 E2E 需用户同意并清理。
- 预发布阶段不做通用兼容层；只移除本项目自己遗留的 `eggrolls-JLPT10k-v3` 默认值造成的过期配置。

## Task Map

| 子任务 | 交付物 | 顺序 |
| --- | --- | --- |
| `11-11-anki-5mdld-correctness` | 5mdld 笔记类型发现、`SentFurigana` 注音/高亮、追加补字段、找不到目标词警告、新词提示 | A，先做 |
| `11-11-anki-profile-engine-core` | `AnkiNoteTypeProfile` schema/validator、内置 5mdld profile、通用引擎、只读校验、导入/导出、设置页 UI | B，A 之后 |
| `11-11-anki-profile-skill` | ~~make-skills profile 生成 skill~~（2026-11-11 取消；技能目录已删除） | 取消 |

父任务负责跨子任务验收、集成评审、术语/ADR/change-log 收口；不直接作为实现目标。

## Cross-child Acceptance

- [ ] A 完成后，真实 5mdld 笔记类型上新建/追加卡片，`SentFuriganaN` 含 `漢字[かんじ]` 与目标词 `<b>`，背面目标词按卡组 CSS 变色；缺失模型时明确报错，不调用 `createModel`。
- [ ] B 完成后，内置 5mdld profile 与 A 的行为一致；导入一个字段不同的通用 profile，能映射单词/例句/译文/音频并写入；字段漂移时给出 warning 而不是静默写错。
- [ ] B 完成后，当前映射可导出为 JSON 并重新导入得到等价配置；不修改用户笔记类型模板/CSS/字段。
- [ ] C 完成后，skill 在 5mdld 与一个对比卡组上产出可被应用 schema 接受的 profile；未解决角色明确列出；`npm run format:md` 与 `npm run check:md` 在 make-skills 通过。
- [ ] 全链路通过 `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`；真实 Anki E2E 已按项目规则取证并清理。
- [ ] 新增 ADR（Anki note type profile/capability detection）并在 `CONTEXT.md` 补充牌组/笔记类型/卡片模板/字段映射/profile/目标词高亮/例句槽术语。

## Non-goals

- XML profile 格式。
- 从 profile 创建/覆盖笔记类型、模板、CSS、字段结构。
- 自动填充 `VocabDefSC` 释义（词卡 glossary 不保证中文释义）；自动生成单词音频、音调。
- 多语言分词/注音/释义运行时支持。
- 云端 profile 市场、自动下载、运行时 LLM。
- 修改 5mdld 卡组模板/CSS 或向用户分发完整模板。

## Notes

- 用户已逐项采纳 2026-11-11 grilling 的推荐：A/B/C 拆分、JSON only、profile 只存意图、5mdld 作为内置 profile、自动发现/手动映射为主、skill 由子代理调用 `skill-creator`。
- 调研证据见 `research/anki-5mdld-template-highlight.md`、`research/ankiconnect-model-profile-apis.md`、`research/current-anki-implementation.md`。
