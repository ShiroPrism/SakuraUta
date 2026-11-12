# Design — Anki 自定义字段模板与重复策略

## 1. 问题与边界

当前 profile 只有角色 → 字段映射，字段内容由 `buildFields` 的固定规则生成：

- `word` → 词形；`wordReading` → 读音；
- `sentence` → 原文（仅当 `highlight.target=sentence` 且语法是纯文本时才带高亮）；
- `sentenceReading` → 注音/高亮渲染后的例句；
- `sentenceTranslation` → 译文；`sentenceAudio` → `[sound:…]`；
- `extras.posField` / `timestampField` / `definitionField` 单独写。

这能覆盖 5mdld，但无法表达“把词形 + 读音放进同一个字段”“把来源写进自定义字段”“某个字段用纯文本、另一个字段用注音”等需求。Yomitan 的字段标记是同类问题的成熟解法，但它允许 Handlebars；本项目只做受控标记。

边界不变：

- profile 是内部 TS 契约，不是可执行模板；不恢复 JSON 导入/导出。
- 不修改 Anki 的模板 / CSS / 字段结构，不调用 `createModel` / `updateModelTemplates` / `updateModelStyling`。
- 模板渲染在共享层是纯函数；主进程只在组装字段时调用。

## 2. 数据契约

### 2.1 新字段

`apps/desktop/src/shared/types/ankiProfile.ts`：

```ts
export const ANKI_TEMPLATE_MARKERS = [
  'word',
  'reading',
  'sentence',
  'sentenceFurigana',
  'translation',
  'audio',
  'pos',
  'source',
  'tags'
] as const;

export type AnkiTemplateMarker = (typeof ANKI_TEMPLATE_MARKERS)[number];

export interface AnkiNoteTypeProfile {
  // ...现有字段
  /** 字段名 → 受控标记模板；字段名必须与实时 modelFieldNames 精确匹配。 */
  templates?: Record<string, string>;
}
```

`templates` 可选：

- 缺省 / 空对象 → 完全走现有角色默认行为（内置 5mdld、旧 localStorage 自定义 profile 不变）。
- 某个字段有模板 → 该字段由模板渲染，角色默认值不再覆盖它。
- 某个字段没有模板但在角色里 → 仍走角色默认值。
- 模板字段不在任何角色里 → 只在新建时写入（非槽字段）。

### 2.2 标记语义

| 标记 | 值 | 空值行为 |
| --- | --- | --- |
| `{word}` | `baseForm` | 空串 |
| `{reading}` | 目标词读音 | 空串 |
| `{sentence}` | 当前槽例句纯文本（`rawText`） | 空串 |
| `{sentenceFurigana}` | 按 `highlight` 渲染的当前槽例句（日语为注音 + 目标词高亮；纯文本语法时只加高亮） | 空串 |
| `{translation}` | 当前槽选中行译文，空格连接 | 空串 |
| `{audio}` | `[sound:<storeMediaFile 实际文件名>]` | 空串 |
| `{pos}` | 目标词词性 | 空串 |
| `{source}` | 当前歌曲标题（无法确定时为空） | 空串 |
| `{tags}` | `buildTags(profile)` 用空格连接 | 空串 |

规则：

- 只替换完整、已知的标记；未知 `{...}` 在纯校验阶段报错。
- 花括号只用于标记；不支持字面 `{` / `}`。`{{word}}`、`{word` 都被拒绝。
- 模板按字面保留其它字符（包括空格、换行、HTML、Anki 注音语法）。不自动补空格。
- `{sentenceFurigana}` 是否加粗/变色由现有 `highlight.wrap` / `highlight.syntax` 决定；`highlight.syntax='none'` 或 `wrap='none'` 时只输出注音/原文。

### 2.3 纯函数

同文件内新增：

```ts
export function validateAnkiTemplate(template: string): string[];
export function renderAnkiTemplate(
  template: string,
  values: Partial<Record<AnkiTemplateMarker, string>>
): string;
export function defaultTemplateForRole(
  profile: AnkiNoteTypeProfile,
  role: AnkiProfileRole
): string | null;
export function materializeProfileTemplates(profile: AnkiNoteTypeProfile): AnkiNoteTypeProfile;
```

- `validateAnkiTemplate`：先用 `/\{([^{}]*)\}/g` 找标记；不在集合内 → 错误；再把已知标记删掉，若仍含 `{` / `}` → “未闭合或多余花括号”错误。
- `renderAnkiTemplate`：只替换 `ANKI_TEMPLATE_MARKERS` 中的标记，缺值 → `''`。
- `defaultTemplateForRole`：把现有角色默认内容翻译成等价标记。
  - `word` → `{word}`；`wordReading` → `{reading}`；
  - `sentence` → 若现有 effectiveTarget 会选 `sentence`（`highlight.target=sentence` 且语法为纯文本/bold）则 `{sentenceFurigana}`，否则 `{sentence}`；
  - `sentenceReading` → `{sentenceFurigana}`；
  - `sentenceTranslation` → `{translation}`；
  - `sentenceAudio` / `wordAudio` → `{audio}`；
  - `image` / `notes` → `null`。
- `materializeProfileTemplates`：深拷贝 profile，为每个角色字段补默认模板（已存在的不覆盖）。`extras` 字段继续走原 extras 路径（`timestampField` / `definitionField` 没有标记；`posField` 可在 UI 里手动添加 `{pos}` 模板）。

`validateAnkiProfile`：

- `templates` 必须是普通对象；键非空；值必须是字符串。
- 每个值调用 `validateAnkiTemplate`。
- `TOP_LEVEL_KEYS` 增加 `templates`。

## 3. 组装字段

`apps/desktop/src/main/services/ankiProfileService.ts` 重写 `buildFields` 的字段赋值部分，保留现有文本渲染与 extras 逻辑。

### 3.1 槽位判定

- 槽位仍由 `roles.sentence` / `sentenceReading` / `sentenceTranslation` / `sentenceAudio` 的字段数组定义；`buildFields` 遍历角色字段时，数组下标就是槽位号。
- 槽位数量仍由 `roles.sentence.fields` 决定；`append.slots` 必须与之一致。
- 同一个字段出现在多个槽位角色的不同下标时，校验阶段给出 warning（见 §5）。

### 3.2 新建（slotIndex = 0）

1. 计算全局值：`word` / `reading` / `pos` / `source` / `tags`。
2. 计算当前槽值：`sentence`（rawText）、`sentenceFurigana`（`buildAnkiSentenceText(...)` 的 reading.text）、`translation`、`audio`。
3. 遍历所有角色字段：
   - 字段有模板：
     - 字段属于例句槽且 `index !== activeSlot` → 写 `''`；
     - 否则用当前槽上下文渲染模板。
   - 字段没有模板 → 用现有角色默认值（非当前槽写 `''`）。
4. 遍历模板键中不属于任何角色的字段：用当前槽上下文渲染（只新建写）。
5. extras：字段已有模板则跳过，否则按现有逻辑写 `pos` / 时间戳 / 空释义。
6. 按实时 `fieldNames` 过滤。

### 3.3 追加（slotIndex = 目标空槽）

1. 仍用 `roles.sentence` 找第一个空槽。
2. `buildFields(profile, { ...data, slotIndex })`：
   - 目标槽字段用目标槽上下文渲染；
   - 其它槽字段写 `''`；
   - 非槽字段也按当前槽上下文渲染，但不会进入 `pickSlotFields`。
3. `pickSlotFields` 选中四个例句角色在目标槽的字段；模板字段只有同时属于这些角色时才会随槽写入。非槽模板字段只在新建时写。
4. 只 `updateNoteFields` 选中字段；词条、extras、其它槽位不变。

### 3.4 高亮警告

现有 `WARNING_TARGET_NOT_HIGHLIGHTED` 保留，但只在“确实会渲染高亮”时判断：

```ts
const templateUsesFurigana = Object.values(templates).some((t) => t.includes('{sentenceFurigana}'));
const readingFallbackUsed =
  readingRoleMapped && getRoleSlots(profile.roles.sentenceReading).some((f) => !(f in templates));
const sentenceFallbackUsed =
  effectiveTarget === 'sentence' && getRoleSlots(profile.roles.sentence).some((f) => !(f in templates));
```

- 任一模板使用 `{sentenceFurigana}`，或 reading 角色有字段走默认 → 用 `reading.matched`；
- 否则 sentence 角色有字段走默认且 effectiveTarget 为 sentence → 用 `sentence.matched`；
- 都不成立 → 不发警告（用户显式选择纯文本模板）。

## 4. 设置页

`apps/desktop/src/renderer/composables/useAnkiProfileSettings.ts`：

```ts
fieldRows: AnkiFieldRow[];             // 实时模型全部字段 + 模板 + 用途
duplicatePolicy: AnkiDuplicatePolicy;
duplicateMatchField: string;
copyActiveToCustom(overwrite?: boolean): boolean;
setDuplicatePolicy(policy: AnkiDuplicatePolicy): void;
setDuplicateMatchField(field: string): void;
updateFieldTemplate(field: string, template: string): void;
```

`AnkiFieldRow`：`field` / `template` / `role` / `slotIndex` / `slotCount` / `defaultTemplate` / `extraKind` / `isExtra`。字段顺序完全跟随实时 `modelFieldNames`。

行为：

- `copyActiveToCustom()`：
  - 复制 `activeProfile`（内置或自定义），`id='custom'`、`displayName='自定义映射'`、`source.generatedBy='manual'`；
  - `materializeProfileTemplates`；
  - 若已有 custom 且 `overwrite !== true` → 返回 false，不覆盖；
  - 成功后 `activeProfileId='custom'`，持久化并校验。
- `setDuplicatePolicy(policy)`：
  - 基于当前 active（或草稿）克隆为 custom；
  - 写 `duplicate.policy`；
  - `policy === 'append'` 时确保 `append = { slots: max(sentenceSlots, 1), preferEmpty: true }`；
  - 持久化并校验。
- `updateFieldTemplate(field, template)`：逐字段写入；非空模板写入该字段，空值删除该字段模板（角色字段回退角色默认，非角色字段停止写入）。
- `setDuplicateMatchField(field)`：写 `duplicate.matchField`；空值删除后回退到 `roles.word` 字段。
- `fieldRows`：按 `fieldNames` 生成；附带角色/槽位（`role` / `slotIndex` / `slotCount`）、默认模板与 extras 类型（pos/timestamp/definition），供 UI 显示用途徽标。
- `draftProfileFromModel`：生成角色后调用 `materializeProfileTemplates`，让通用草稿一进入自定义就有可编辑模板。

`AnkiSettingsPanel.vue`：

- 分三块：`目标`（牌组 / 笔记类型 + 刷新）、`写入策略`（配置来源 / 同词笔记 / 同词比对字段 / 同步）、`字段与内容`（实时模型全部字段 + 逐字段模板）。
- 内置映射时显示“复制为自定义映射”按钮：
  - 无 custom → 直接复制；
  - 已有 custom → 按钮禁用并提示已有自定义映射（避免静默覆盖）。
- `字段与内容` 设置页块只保留摘要：字段数 / 已填写模板数 / 例句槽字段数 + 已填写字段 chips + 「编辑字段与内容」按钮；完整字段表放进 `AnkiFieldConfigDialog`。
- 弹窗：
  - 宽度 `min(920px, 100vw-48px)`，最大高度 `min(78vh, 760px)`；头部、筛选行、表头固定，仅字段行内部滚动；
  - 字段名/用途筛选（含清空、空筛选态），固定表头；
  - 列：字段名 / 用途 / 内容模板；用途徽标：语义角色 + 槽位（如「例句 1/4」）、`自动 · 词性/时间戳/留空`、或「仅新建 / 未使用」；
  - 模板 placeholder 显示角色默认；空值对角色字段回退默认、对非角色字段表示不写入；
  - 多槽字段逐字段编辑，不再用固定角色行，也不再有「其它字段」区；
  - 底部显示已填写模板数与「更改立即保存」，提供「完成」关闭。
- 所有配置常显，不做折叠；不新增弹窗。
- 顺手修正该组件错误的 `../composables/...` 类型导入：`AnkiProfileSettingsController` 从 `../../composables/...` 导入，`AnkiProfileRole` 从 `@shared/types/ankiProfile.js` 导入。

## 5. 校验扩展

`validateProfileAgainstModel`：

- 模板字段不在实时模型 → warning：`模板字段「X」不在笔记类型「Y」中，将被忽略`。
- 模板字段的 `{{text:...}}` / 不在卡片模板上的 warning：现有角色循环已覆盖角色字段；对“只在模板里出现”的字段补一遍。
- 模板使用 `{sentenceFurigana}` 但 `highlight` 缺省或 `syntax='none'` → warning：`模板使用 {sentenceFurigana}，但 profile 未配置高亮；只写注音/原文`。
- 同一字段出现在多个槽位角色的不同索引 → warning：`字段「X」同时映射到多个例句槽位`。
- 模板键大小写/空格不匹配实时字段 → 由“不在模型中”warning 暴露。

纯校验不检查实时模型，只检查标记与形状。

## 6. `{source}` 数据

- `AnkiCardPayload` 增加可选 `sourceTitle?: string`。
- `AnkiCardDialog` 增加 `sourceTitle?: string` prop；payload 原样带上。
- `App.vue` 传入当前播放标题：仅当 `currentAnkiTarget.songId === currentMediaSongId` 时传 `playerTitle`，否则空串。
- `AnkiFieldData` 增加 `sourceTitle?: string`；`toFieldData` 透传。
- handler：`sourceTitle` 可选，类型非字符串 → 400；不改变既有请求合法性。

## 7. 兼容与回滚

- `templates` 可选；没有它的内置 profile 与旧自定义 profile 行为不变。
- `schemaVersion` 保持 1：这是同一应用内部契约的可选扩展，不对外分发；预发布阶段不为旧版本做兼容层。
- 回滚：revert 本次提交即可；新自定义 profile 多出的 `templates` 会被旧 validator 以“未知字段”拒绝，属于预期的不向后兼容。
- 不会写坏 Anki：所有模板只决定字段文本，字段名仍按实时 `modelFieldNames` 过滤；不调用模板/CSS 写入 API。

## 8. 文件落点

- `apps/desktop/src/shared/types/ankiProfile.ts`：标记常量、`templates`、validator、render、默认模板/物化。
- `apps/desktop/src/shared/types/anki.ts`：`sourceTitle`。
- `apps/desktop/src/main/services/ankiProfileService.ts`：模板组字段、槽位、追加、校验 warning。
- `apps/desktop/src/main/services/ankiService.ts`：`toFieldData` 透传 `sourceTitle`。
- `apps/desktop/src/main/handlers/ankiHandlers.ts`：`sourceTitle` 形状校验。
- `apps/desktop/src/renderer/composables/useAnkiProfileSettings.ts`：复制、模板 CRUD、重复策略。
- `apps/desktop/src/renderer/components/anki/AnkiSettingsPanel.vue`：UI + 修正 import。
- `apps/desktop/src/renderer/components/anki/AnkiCardDialog.vue`、`App.vue`、`useAnki.ts`：`sourceTitle` 透传。
- `apps/desktop/tests/anki-profile.test.mjs`、`anki-profile-settings.test.mjs`、`anki-profile-handler.test.mjs`、`anki-note-type.test.mjs`：新回归。
- `docs/adr/0060-anki-note-type-profiles.md`、`change-log/0.68.0.md`、`.agents/skills/project-verify/references/desktop-anki.md`：契约与验证说明。

## 9. 测试策略

- 纯函数：标记校验、渲染、默认模板物化、`templates` 契约。
- service：模板字段当前槽/其它槽、非槽字段只新建写、追加只写目标槽、默认回退、5mdld 复制等价、`{source}`/`{tags}` 空值。
- controller：`copyActiveToCustom`、`setDuplicatePolicy('append')` 补 slots、`updateRole` 清理/补模板、草稿物化。
- handler：`sourceTitle` 合法/非法、`templates` profile 透传。
- 真实 E2E：现有 `manual-anki-e2e.mjs` 增加“复制 5mdld → 修改模板 → 出卡”，以及 skip/append/allow 三种策略；测试后删除笔记/媒体/临时牌组。

## 10. 风险

| 风险 | 处理 |
| --- | --- |
| 用户把注音模板写进纯文本字段，Anki 显示方括号 | 模板是显式选择；校验对 `{{text:}}` 和 `{{furigana:}}` 给 warning，不自动改写 |
| 多槽字段模板只写一个槽，追加错位 | 槽位仍由角色数组决定；`append.slots` 校验；追加只选目标槽的角色字段 |
| 模板字段名拼错 | 实时校验 warning；`pickModelFields` 过滤未知字段 |
| 5mdld 复制后行为变化 | `defaultTemplateForRole` 必须复刻 effectiveTarget；测试逐字段比较复制前后 |
| localStorage 旧 profile 与新 UI 不匹配 | `templates` 可选，旧 profile 继续走角色默认 |
| 组件类型导入路径错误掩盖问题 | 本次修正 import；`vue-tsc` 未覆盖 .vue，靠构建 + 测试兜底 |
