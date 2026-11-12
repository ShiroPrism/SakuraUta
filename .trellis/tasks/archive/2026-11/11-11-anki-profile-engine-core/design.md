# Design — Anki 笔记类型 profile 引擎与导入导出

> 2026-11-11 收口：删除用户侧导入/导出；设置页只保留目标牌组/笔记类型/映射策略三个 Select；自定义映射从实时字段生成并存 localStorage；外部 JSON Schema 与 make-skills skill 已取消，profile 仅内部契约。下文导入/导出/schema 设计视为历史。

## 1. 契约与落点

- `apps/desktop/src/shared/types/ankiProfile.ts`：TS 类型 + `validateAnkiProfile()` 纯函数（浏览器安全，无 Node 依赖）。
- `apps/desktop/src/shared/ankiProfile.schema.json`：JSON Schema；外部 skill/工具读取；与 TS validator 用同一组单测钉住。
- `apps/desktop/src/main/services/ankiProfiles/builtin/eggrolls-jlpt10k-v3.json`：内置 profile；registry 读取。
- `apps/desktop/src/main/services/ankiProfileService.ts`：匹配 / 校验 / 角色→字段 payload。
- `apps/desktop/src/main/services/ankiService.ts`：AnkiConnect 发现/写入/去重/同步；不再有 5mdld 专用字段常量。
- `apps/desktop/src/main/handlers/ankiHandlers.ts`：新增 catalog/validate 路由；`POST /api/anki/cards` 接受 profile + tokens。

## 2. Profile 结构

见父任务 `design.md` §3。补充：
- `roles.sentence.fields[]` 的顺序即槽位顺序；`append.preferEmpty` 目前只支持 true。
- `highlight.target` 指向 `sentence` 或 `sentenceReading`；`sentenceReading` 未映射时回退 `sentence`。
- `duplicate.matchField` 缺省用 `roles.word.field`；`scope` 缺省 `deck`。
- `tags.fixed` 由应用注入（默认 `['okashi']`）；`allowExtra` 决定是否显示额外标签输入。
- `source` 仅元数据，不参与匹配/写入。

## 3. 内置 5mdld profile

- 文件名固定 `eggrolls-jlpt10k-v3.json`，内容见父任务 `design.md` §3.2。
- `match.requiredFields` 至少包含 `VocabKanji`、`SentKanji1`、`SentFurigana1`、`SentAudio1`、`SentDefSC1`。
- 版本比较：从 modelName 提取 `v3` / `v3.5` / `v3.10`，按数字段比较；名称不匹配但字段匹配的模型仍可作为候选（低分）。
- 设置页显示“已识别：eggrolls-JLPT10k-v3.5（4 例句槽）”。

## 4. 发现/匹配/校验 API

新增主进程服务方法（由 handlers 暴露）：

```ts
interface AnkiCatalog {
  decks: string[];
  models: Array<{ name: string; fieldNames: string[]; matchedProfileId?: string; score?: number }>;
}
getAnkiCatalog(url: string): Promise<AnkiCatalog>;

interface ProfileValidation {
  ok: boolean;
  warnings: string[];
  unresolvedRoles: AnkiProfileRole[];
  resolvedFields: Partial<Record<AnkiProfileRole, string[]>>;
}
validateProfile(url: string, profile: AnkiNoteTypeProfile, modelName: string): Promise<ProfileValidation>;
```

HTTP：
- `GET /api/anki/catalog?url=...` → `AnkiCatalog`。
- `POST /api/anki/profile/validate` → `{ url, profile, modelName }` → `ProfileValidation`。
- `POST /api/anki/cards` → 现有 payload + `profile` + `profileId?` + `selectedLines[].tokens`。

handler 只做参数解析/状态码；匹配/校验/组装在 `ankiProfileService`。

## 5. 校验规则

| 规则 | 来源 | 结果 |
| --- | --- | --- |
| 笔记类型存在 | `modelNames` | 不存在 → error，不写卡 |
| 角色字段存在 | `modelFieldNames` | 缺失 → unresolvedRoles + warning |
| 字段在卡片上 | `modelFieldsOnTemplates` | 不在任何模板 → warning（“写了但看不到”） |
| 模板过滤器 | `modelTemplates` | `{{text:}}` → 禁用富文本高亮；`{{cloze:}}` → unsupported；`{{furigana:}}` → 允许 `anki-furigana` |
| `<b>/<strong>` 样式 | `modelStyling` | 检测到重置/无色 → warning；不修改 |
| 槽位 | `roles.sentence.fields.length` vs `append.slots` | 不一致 → append 不可用/warning |
| 音频字段 | `modelFieldsOnTemplates` | 音频字段不在卡片上 → warning |
| 未知 schemaVersion | profile | 拒绝并提示 |

每次提交前重新校验，防止设置页校验后模型被改。

## 6. 写入引擎

`buildFields(profile, liveModel, data)`：
- `word` = baseForm；`wordReading` = reading。
- `sentence.fields[i]` = joined rawText。
- `sentenceReading.fields[i]` = `buildAnkiSentenceReading(...)` 的 text（按 `highlight.syntax`）。
- `sentenceTranslation.fields[i]` = translations.join(' ')。
- `sentenceAudio.fields[i]` = `[sound:<storeMediaFile 返回名>]`。
- 可选 `wordAudio`/`image`/`notes`。
- 所有字段名必须来自实时 `modelFieldNames`；不写未知字段。

重复：
- `append`：`findNotes` 用 `deck:"<deck>" note:"<model>" <matchField>:"<word>"`；找第一个空 sentence 槽；`updateNoteFields` 同步写 sentence/reading/translation/audio。
- `skip`：同词存在 → 返回冲突结果（不写）；建议 `status:'error'` + 明确 message，或新增 `status:'skipped'`（实现时选一并更新类型/UI）。
- `allow`：`addNote.options.allowDuplicate=true`；仍可用 `canAddNotes` 预检提示。
- 通用 profile 默认 `skip`；5mdld profile 默认 `append`。

同步：
- profile 或设置中的 `syncAfterAdd` 为 true 时，在成功写卡后调用 `sync`；失败/超时只追加 warning，不回滚卡片。

标签：
- `tags.fixed`（默认 `['okashi']`）+ 额外标签；空标签过滤。

## 7. 设置页 UI

- 从 `SettingsPanel.vue` 抽出 `AnkiSettingsPanel.vue`（Anki 区继续变大；保持 props/emits 现有风格）。
- 结构（常显，不折叠）：
  1. 连接：URL + “刷新 Anki 数据”。
  2. Profile：下拉（内置/已导入/自定义）、导入、导出当前映射、删除导入项。
  3. 目标：牌组下拉（可手填）、笔记类型下拉（可手填）。
  4. 字段映射：角色网格；自动填充；未解决角色用 warning 色；每一行一个 Select。
  5. 策略：额外标签、添加后同步 toggle；展示 profile 的重复策略（只读或可改，按实现）。
  6. 校验摘要：warning 列表；不弹二次确认。
- 离线/Anki 未运行：保留下拉上次值/手填；刷新失败给非阻断提示。
- 弹窗不加配置；提交时用当前生效 profile。

## 8. 存储与迁移

- localStorage 新增：
  - `ankiProfiles`: 已导入 profile 数组（含 `id`、`profile`、`importedAt`）；
  - `ankiActiveProfileId`;
  - `ankiFieldOverrides`（角色→字段，手动覆盖）；
  - `ankiExtraTags`;
  - `ankiSyncAfterAdd`.
- 现有 `ankiConnectUrl/ankiDeckName/ankiNoteType` 保留。
- 旧默认 `eggrolls-JLPT10k-v3`：不再作为默认；若 localStorage 中是该值且实时模型不存在，清空并走自动发现（只处理本项目自己的旧默认，不做通用兼容层）。
- 导入：文件选择 → 读取文本 → JSON.parse → schema 校验 → 实时模型校验 → 显示摘要 → 保存。
- 导出：当前生效 profile + overrides + defaultDeck + 额外标签 → 格式化 JSON → 保存文件；`source.generatedBy='export'`。

## 9. 多语言/安全/漂移

- `language` 仅元数据；非 `ja` profile 在设置页提示“当前仅日语支持注音/目标词匹配”，仍允许保存/导出。
- profile 不包含 HTML/CSS/JS；不执行任何字段内容以外的代码；字段名精确匹配实时模型。
- 不调用 `createModel`/`updateModelTemplates`/`updateModelStyling`。
- 每次 `POST /api/anki/cards` 重新校验；漂移 → 返回 error/warning，不静默写。
- 导入文件大小限制（例如 256KB）与 JSON 深度保护；不远程下载。

## 10. 测试

- `ankiProfile` validator：必填角色、槽位、未知版本、未知字段、非法 JSON。
- discovery/match：v3/v3.5/v3.10 排序；字段不匹配；override 缺失。
- validation：字段不在模板、`{{text:}}`、`{{cloze:}}`、CSS 重置、音频字段不在卡片。
- payload：5mdld 多槽、通用单槽、注音策略、音频、标签、warnings。
- duplicate：append/skip/allow 三条路径；槽满。
- import/export：round-trip；非法文件；旧默认迁移。
- UI：设置页切换 profile/模型、字段漂移 warning、导入导出（mock catalog）。
- 真实 Anki E2E：5mdld 回归 + 临时自定义 note type。

## 11. ADR / 术语 / change-log

- ADR：Anki note type profile + 能力识别 + 只读校验 + 不修改用户模板。编号取 `docs/adr` 最大值 +1。
- `CONTEXT.md`：牌组（Deck，别名卡组）、笔记类型（Note Type / Model）、卡片模板（Card Template）、字段映射（Field Mapping）、笔记类型 profile、目标词高亮、例句槽。
- `change-log/`：新增版本文件，记录行为变化（profile 导入/导出、5mdld 发现、UI）。
