# Design — Anki 制卡正确性与笔记类型 profile 引擎

> 2026-11-11 收口：删除用户侧 profile 导入/导出；设置页为「牌组 Select + 笔记类型 Select + 映射策略 Select（内置/自定义）」；外部 JSON Schema 与 make-skills skill 已取消，profile 仅内部契约。下文导入/导出/skill 相关设计视为历史。

## 1. 问题与边界

当前实现把 5mdld 的笔记类型名、字段名、4 个例句槽、去重字段都硬编码在 `ankiService.ts`，并在模型缺失时用 `createModel` 造一个同名简化模板。结果是：
- 卡组升级到 `eggrolls-JLPT10k-v3.5` 后默认值过期，可能落到伪模型；
- 只写 `SentKanjiN`，不写模板真正用于高亮的 `SentFuriganaN`；
- 无法适配其他语言/其他作者的不同字段命名。

本设计把“5mdld 专用逻辑”收敛为“内置 profile + 通用引擎”，让 5mdld 成为第一个 profile，而不是唯一代码路径。

## 2. 分层

```
Renderer
  Settings: profile 选择 / 牌组+笔记类型 / 字段映射 / 导入导出 / 校验警告
  Card dialog: 只负责选歌词行、试听、提交
        │ HTTP（apiClient）
        ▼
Main
  handlers/ankiHandlers.ts         transport（200 + AnkiSubmitResult / 400 / 500）
  services/ankiProfileService.ts   profile 匹配 / 校验 / 角色→字段 payload 组装
  services/ankiService.ts          discovery / addNote / updateNoteFields / storeMediaFile / sync
        │ AnkiConnect HTTP
        ▼
Anki

Shared
  src/shared/types/ankiProfile.ts  profile TS 类型 + validator
  src/shared/ankiProfile.schema.json  JSON Schema（供 skill/外部工具读取）

External
  F:\make-skills\...\anki-profile\ 由子代理调用 skill-creator 创建的 profile 生成 skill
```

## 3. Profile 契约

### 3.1 类型

```ts
export type AnkiProfileRole =
  | 'word'
  | 'wordReading'
  | 'sentence'
  | 'sentenceReading'
  | 'sentenceTranslation'
  | 'sentenceAudio'
  | 'wordAudio'
  | 'image'
  | 'notes';

export interface AnkiNoteTypeProfile {
  schemaVersion: 1;
  kind: 'anki-note-type-profile';
  id: string;
  displayName: string;
  language?: string;              // 'ja' | 'zh' | 'en' … 仅元数据
  match?: {
    modelName?: string;           // 正则；只用于排序/提示
    requiredFields?: string[];    // 能力识别的最小字段集合
  };
  defaultDeck?: string;
  roles: Partial<Record<AnkiProfileRole, {
    field?: string;
    fields?: string[];            // 多槽（5mdld 的 4 个例句槽）
  }>>;
  highlight?: {
    target: 'sentence' | 'sentenceReading';
    syntax: 'anki-furigana' | 'html-ruby' | 'bold' | 'none';
    wrap: 'b' | 'strong' | 'none';
    allOccurrences?: boolean;
  };
  append?: { slots: number; preferEmpty: true };
  duplicate?: {
    policy: 'append' | 'skip' | 'allow';
    matchField?: string;          // 缺省用 roles.word.field
    scope?: 'collection' | 'deck';
  };
  tags?: { fixed?: string[]; allowExtra?: boolean };
  source?: {
    url?: string;
    generatedBy?: 'builtin' | 'skill' | 'manual' | 'export';
    schemaVersion?: number;
    generatedAt?: string;
  };
}
```

约束：
- 角色名语言中立；不在角色名里出现 `furigana`/`pinyin`。读法如何渲染由 `highlight` 和字段内容决定。
- `sentence` 必须有；`word` 必须有；其他角色可选。
- 有 `fields` 数组时，数组长度即槽数；`append.slots` 必须与之一致。
- profile 不含模板 HTML/CSS；字段名必须与实时 `modelFieldNames` 精确匹配。
- `schemaVersion` 当前只接受 `1`；未知版本明确报错，不静默迁移。

### 3.2 内置 5mdld profile（JSON）

```json
{
  "schemaVersion": 1,
  "kind": "anki-note-type-profile",
  "id": "eggrolls-jlpt10k-v3",
  "displayName": "eggrolls JLPT10k v3",
  "language": "ja",
  "match": {
    "modelName": "^eggrolls-JLPT10k-v3(\\.\\d+)?$",
    "requiredFields": ["VocabKanji", "SentKanji1", "SentFurigana1", "SentAudio1"]
  },
  "defaultDeck": "eggrolls-JLPT10k-v3.5",
  "roles": {
    "word": { "field": "VocabKanji" },
    "wordReading": { "field": "VocabFurigana" },
    "sentence": { "fields": ["SentKanji1", "SentKanji2", "SentKanji3", "SentKanji4"] },
    "sentenceReading": { "fields": ["SentFurigana1", "SentFurigana2", "SentFurigana3", "SentFurigana4"] },
    "sentenceTranslation": { "fields": ["SentDefSC1", "SentDefSC2", "SentDefSC3", "SentDefSC4"] },
    "sentenceAudio": { "fields": ["SentAudio1", "SentAudio2", "SentAudio3", "SentAudio4"] }
  },
  "highlight": { "target": "sentenceReading", "syntax": "anki-furigana", "wrap": "b", "allOccurrences": true },
  "append": { "slots": 4, "preferEmpty": true },
  "duplicate": { "policy": "append", "matchField": "VocabKanji", "scope": "deck" },
  "tags": { "fixed": ["okashi"], "allowExtra": true },
  "source": { "url": "https://github.com/5mdld/anki-jlpt-decks", "generatedBy": "builtin" }
}
```

内置 profile 放在主进程可读的静态文件（建议 `apps/desktop/src/main/services/ankiProfiles/builtin/eggrolls-jlpt10k-v3.json`），通过一个 profile registry 加载；不要在主进程里再写一份字段常量。

## 4. 能力发现与匹配

`discoverNoteTypes(url)`：
1. `modelNames`。
2. 对候选逐个 `modelFieldNames`（会话内缓存）。
3. 计算字段匹配分：
   - 必须包含 profile 的 `match.requiredFields`；
   - 名称匹配 `match.modelName` 加分；
   - 版本号更高者优先（`v3.5` > `v3`）。
4. 返回 `{ modelName, fieldNames, matchedProfileId, score }[]`。

选择规则：
- 设置里 `ankiNoteType` 非空：必须存在，否则报错并列出可用候选。
- `ankiNoteType` 为空：取最高分候选；没有候选则报错，提示导入 5mdld 卡组或选择其他笔记类型。
- 绝不调用 `createModel`。

## 5. 校验（只读）

`validateProfile(profile, liveModel)` 返回 `{ ok, warnings, unresolvedRoles }`：

| 检查 | API | 失败处理 |
| --- | --- | --- |
| 字段存在 | `modelFieldNames` | 未解决角色，要求手动映射 |
| 字段在卡片上 | `modelFieldsOnTemplates` | warning：映射了但模板不显示 |
| 模板过滤器 | `modelTemplates` | `{{text:}}` 会剥 HTML → 禁用富文本高亮；`{{cloze:}}` → 明确不支持；`{{furigana:}}` → 允许 `anki-furigana` |
| `<b>/<strong>` 样式 | `modelStyling` | warning：可能被重置/无色；不修改用户 CSS |
| 槽位数量 | 字段数组 vs `append.slots` | warning/拒绝 append |
| 音频字段显示 | `modelFieldsOnTemplates` + 字段名 | warning：音频字段不在卡片上 |

校验结果在设置页显示；提交时主进程重新校验一次，避免 profile/模型漂移后静默写错。

## 6. 写入流程

`POST /api/anki/cards` payload 在现有字段上增加：
- `profile: AnkiNoteTypeProfile`（实际生效的 profile，含用户手动覆盖）；
- `profileId?: string`；
- `selectedLines[].tokens?: { surface; base; reading?; pos? }[]`。

主进程：
1. `checkAnkiAvailable`。
2. 解析/校验 profile（实时模型）。
3. 按角色组装字段：
   - `word`、`wordReading`；
   - 句子槽：`sentence.fields[i]` 写纯文本；`sentenceReading.fields[i]` 写注音 + 目标词 `<b>`；
   - `sentenceTranslation.fields[i]`；`sentenceAudio.fields[i] = [sound:<storeMediaFile 返回名>]`；
   - 可选 `wordAudio`/`image`/`notes`。
4. `sliceAudio` → `storeMediaFile`（现有不变量不变）。
5. 去重/追加：
   - `append`：按 `duplicate.matchField` 找同词笔记；找第一个空 sentence 槽；`updateNoteFields` 同时写 sentence/reading/translation/audio。
   - `skip`：找到同词笔记则返回 `status:'error'`（或新增 `status:'skipped'`，实现时定）并不写入。
   - `allow`：`allowDuplicate: true` 直接新建。
6. 可选 `sync`（默认关，失败只 warning，不回滚已写入的卡）。
7. 媒体写入成功但笔记写入失败：`deleteMediaFile` 回滚（现有行为）。
8. 返回 `AnkiSubmitResult`，新增 `warnings?: string[]`。

## 7. 高亮生成

`packages/jp-nlp` 新增纯函数（名称实现时定，例如 `buildAnkiSentenceReading`）：
- 输入：`rawText`、`tokens[{surface, base, reading?}]`、`targetBaseForm`、`syntax`。
- 匹配目标：按 token 序列的 `base` 或 `surface` 匹配 `targetBaseForm`（连续多 token 也支持）。
- 注音：含汉字的 token 写 `surface[reading]`（reading 转平假名）；不含汉字写 `surface`；保留 token 之间的原文（空格/标点）。
- 高亮：命中的 token 序列包 `<b>...</b>`；`allOccurrences` 为 true 时全部命中。
- 输出：`{ text: string; matched: boolean }`。
- 若原文含 `[`/`]` 等会干扰 Anki furigana 解析的字符，回退到 `<ruby>` HTML 或转义（实现时用测试钉住）。
- `SentKanjiN` 始终写纯文本 `rawText`，不依赖 `markWords`。

## 8. Renderer / 设置页

- Anki 区（常显，不折叠）：
  - 连接地址（现有）。
  - profile 下拉：内置 + 已导入；显示“已识别：5mdld（4 槽）”或“自定义映射”。
  - 牌组下拉：`deckNames`；允许手填/刷新。
  - 笔记类型下拉：`modelNames`；允许手填/刷新。
  - 字段映射：固定角色网格；自动填充 + 手动下拉；未解决角色高亮。
  - 校验摘要：warning 列表（字段不在模板、`{{text:}}` 剥 HTML、`<b>` 可能被重置、槽位不一致）。
  - 导入 profile / 导出当前映射 / 删除导入的 profile。
  - 额外标签（可选）；添加后同步 toggle（默认关）。
- 弹窗只显示本次选行/试听/提交；不提供第二套配置入口。
- profile 列表与当前映射存 localStorage（现有 Anki 设置同源）；导入/导出走文件选择；不做自动扫描/远程下载。

## 9. 多语言

- Schema 角色语言中立；`language` 仅元数据。
- 当前运行时只对日语歌词制卡（现有 zh/ko 禁用逻辑不变）。
- 其他语言 profile 可导入/保存，但应用只写文本/音频，不承诺分词、注音、释义；设置页明确提示“当前仅日语支持注音/目标词匹配”。

## 10. 安全与漂移

- profile 仅数据；不执行 HTML/CSS/JS；字段名精确匹配实时模型。
- 不调用 `createModel`/`updateModelTemplates`/`updateModelStyling`。
- 导入时校验 `schemaVersion`；未知版本拒绝并提示。
- 每次提交前用实时模型重校验；字段漂移 → warning + 要求重新映射，不静默写。
- 导出 profile 带 `source.generatedBy`/`generatedAt`；导入不信任来源。

## 11. 文件/模块落点（建议）

- `apps/desktop/src/shared/types/ankiProfile.ts`：类型 + 纯 validator。
- `apps/desktop/src/shared/ankiProfile.schema.json`：JSON Schema（外部 skill 读取）。
- `apps/desktop/src/main/services/ankiProfiles/builtin/eggrolls-jlpt10k-v3.json`：内置 profile。
- `apps/desktop/src/main/services/ankiProfileService.ts`：registry / match / validate / roles→fields。
- `apps/desktop/src/main/services/ankiService.ts`：discovery / add / append / media / sync（去掉 createModel 伪模板）。
- `apps/desktop/src/main/handlers/ankiHandlers.ts`：新增 catalog/validate 路由（transport only）。
- `apps/desktop/src/renderer/components/settings/AnkiSettingsPanel.vue`（若 Anki 区继续变大，从 SettingsPanel 抽出）。
- `apps/desktop/src/renderer/composables/useAnki.ts`、`useUiPreferences.ts`、`useSettings.ts`。
- `packages/jp-nlp/src/furigana.ts`（或新增 `anki-furigana.ts`）：注音/高亮纯函数。
- `apps/desktop/tests/`：profile validator、匹配、注音、payload 组装、API 形状。
- `F:\make-skills\<skill-dir>`：外部 skill（Task C）。

## 12. ADR 与术语

- 新增 ADR：Anki note type profile + 能力识别 + 不修改用户模板。编号以创建时 `docs/adr` 最大编号 +1 为准。
- `CONTEXT.md` 补充：
  - 牌组（Deck，别名卡组）
  - 笔记类型（Note Type / Model）
  - 卡片模板（Card Template）
  - 字段映射（Field Mapping）
  - 笔记类型 profile（Note Type Profile）
  - 目标词高亮（Target Word Highlight）
  - 例句槽（Sentence Slot）

## 13. 风险与取舍

- 自动发现无法理解所有语义；因此保留手动映射和“未解决角色”，不硬猜。
- 不同模板可能重置 `<b>` 或剥 HTML；应用只提示，不改用户 CSS。
- profile 是公开可分享格式，必须版本化；预发布阶段对未知版本直接拒绝，不做静默迁移。
- 5mdld 作为内置 profile 可能与未来卡组版本漂移；字段模式 + 实时校验减轻，但不保证 100%。
- skill 的输出质量依赖模型推理；因此要求确定性脚本 + 证据 + 应用侧 schema 校验 + golden 测试。
