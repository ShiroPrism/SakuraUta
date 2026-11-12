# Design — 5mdld 制卡高亮与笔记类型发现

## 1. 数据流变更

```
/api/lyrics-metadata (已有 tokens)
  → AnkiCardDialog 把 tokens 放进 AnkiLyricLine
  → POST /api/anki/cards { baseForm, reading, selectedLines[tokens], ... }
  → ankiService: 发现模型 → 生成 SentFurigana → addNote/updateNoteFields
```

- `AnkiLyricLine` 增加可选 `tokens: Array<{ surface: string; base: string; reading?: string; pos?: string }>`。
- `AnkiModalTarget` 增加可选 `pos?: string`（词卡入口从 `selectedToken.pos` 传入）。
- `AnkiCardPayload` 不新增顶层字段；tokens 随 `selectedLines` 传输。
- `AnkiSubmitResult` 增加 `warnings?: string[]`；`message` 保持主文案。

## 2. Anki 注音/高亮纯函数

建议放在 `packages/jp-nlp/src/furigana.ts`（或新文件 `anki-furigana.ts` 并在 `index.ts` 导出）：

```ts
export interface AnkiSentenceToken { surface: string; base: string; reading?: string }
export function buildAnkiSentenceReading(
  rawText: string,
  tokens: AnkiSentenceToken[],
  targetBaseForm: string,
  options?: { allOccurrences?: boolean }
): { text: string; matched: boolean };
```

算法：
1. 用 token 的 surface 在 rawText 中顺序定位（与 `buildFuriganaHtml` 同口径），保留 token 之间的原文（空格、标点）。
2. 目标匹配：找连续 token 序列，其 `base` 拼接等于 `targetBaseForm`，或 `surface` 拼接等于它；优先 base。
3. 生成注音：含汉字 token 且 reading 存在 → `surface[toHiragana(reading)]`；否则 surface 原文。
4. 对命中的 token 序列包 `<b>...</b>`；`allOccurrences` 默认 true，命中所有匹配序列。
5. HTML 转义原文；若原文含 `[`/`]`（会干扰 Anki furigana 解析）或目标含特殊字符，回退为 `<ruby>` HTML 或做安全转义；用测试钉住。
6. 无 tokens 时：text = escaped rawText，matched = rawText.includes(targetBaseForm)（尽力而为）。
7. 返回 `matched` 供警告使用。

## 3. 笔记类型发现

`ankiService.ts`：

```ts
interface DiscoveredModel { modelName: string; fieldNames: string[]; score: number }
async function discoverEggrollsModel(url: string, override: string): Promise<DiscoveredModel>;
```

- `modelNames` → 逐个 `modelFieldNames`（模块内 Map 缓存，按 url）。
- `REQUIRED_FIELDS = ['VocabKanji', 'SentKanji1', 'SentFurigana1', 'SentAudio1', 'SentDefSC1']`；`SLOT_PATTERNS` 检查 1..4。
- 名称匹配 `^eggrolls-JLPT10k-v3(\.\d+)?$` 加分；版本号数字比较，最高优先。
- override 非空：必须命中精确 modelName；否则抛可行动错误，列出 `modelNames` 中前若干个候选。
- 删除 `EGGROLLS_NOTE_TYPE` 默认、`EGGROLLS_FIELDS`、`EGGROLLS_CSS`、`EGGROLLS_FRONT/BACK`、`ensureNoteTypeExists`。
- `submitAnkiCard` 在写媒体前完成发现，避免媒体写入后才发现模型缺失。

## 4. addNewNote

字段映射：
- `VocabKanji = baseForm`
- `VocabFurigana = reading`
- `VocabPoS = payload.pos ?? ''`（词卡入口有 token pos 时）
- `VocabDefSC = ''`（本任务不自动填）
- `SentKanji1 = selectedLines.map(l => l.rawText).join('')`（保持现有拼接口径）
- `SentFurigana1 = buildAnkiSentenceReading(joinedRawText, allTokens, baseForm).text`
- `SentDefSC1 = translations.join(' ')`
- `SentAudio1 = [sound:<actual filename>]`
- `SentType1/SentDefTC1/...` 保持空。

多行 tokens 拼接：按 selectedLines 顺序拼 tokens；若某行无 tokens，则只用 rawText。拼接后的 rawText 与 tokens 必须同源，避免 indexOf 错位；实现时先构造 `joinedRawText` 与 `joinedTokens`。

结果：
- `matched === false` → `warnings.push('未在例句中找到目标词，已出卡但未高亮')`。
- `VocabDefSC` 为空且是新笔记 → `warnings.push('新词未带释义（VocabDefSC 为空）')`。
- `status` 仍为 `added`。

## 5. appendToExistingNote

- 继续用 `notesInfo` 找第一个空 `SentKanjiN`。
- 更新字段：`SentKanjiN`、`SentFuriganaN`、`SentDefSCN`、`SentAudioN`。
- 若 `matched === false`，仍追加，但 warning。
- 不更新 `SentTypeN`（空 = 例）、`SentDefTCN`（本任务不做繁体）。

## 6. 去重

- 查询使用实际发现的 modelName：`deck:"..." note:"<modelName>" VocabKanji:"<baseForm>"`。
- 保留 `allowDuplicate: true` + 现有 findNotes 预检（5mdld 路径）。
- 去重查询失败仍按现有逻辑返回 null（不阻断）。

## 7. 错误模型

- 模型缺失/字段不全：`status: 'error'`，message 含候选模型与“导入 5mdld 卡组或使用其他笔记类型”。
- 目标词未命中/新词无释义：`status: 'added' | 'appended'` + `warnings`。
- 音频/媒体错误：沿用现有 error message，不写卡。

## 8. 测试

- `packages/jp-nlp`：注音函数单测：
  - 汉字词 `茄子[なす]`、混合词、助词、标点、空格；
  - 活用形（食べた → base 食べる）；
  - 多 token 目标（気になる）；
  - 未命中 matched=false；
  - 原文含 `[`/`]` 的回退。
- `apps/desktop/tests`：mock AnkiConnect：
  - 发现 v3.5；override 缺失报错；无 createModel；
  - addNewNote 写 SentFurigana；append 同步更新；
  - warnings 形状。
- 真实 Anki E2E：临时 deck + 真实 5mdld note type；新建/追加；`notesInfo` 断言 `SentFurigana1` 含 `<b>`；清理。

## 9. 文件落点

- `apps/desktop/src/shared/types/anki.ts`（tokens/pos/warnings）
- `apps/desktop/src/main/handlers/ankiHandlers.ts`（payload 校验 tokens/pos）
- `apps/desktop/src/main/services/ankiService.ts`
- `apps/desktop/src/renderer/components/anki/AnkiCardDialog.vue`
- `apps/desktop/src/renderer/composables/useAnki.ts`（warnings 展示）
- `apps/desktop/src/renderer/composables/useWordDetailPopup.ts`（pos）
- `packages/jp-nlp/src/furigana.ts` / `index.ts`
- `apps/desktop/tests/` + `packages/jp-nlp/tests/`
