# AnkiConnect 模型/字段/写入 API 与 profile 格式调研

日期：2026-11-11

## API 基础

- 端点：默认 `http://127.0.0.1:8765/`（legacy）；调用体 `{"action":"...","version":6,"params":{...}}`；响应 `{"result":...,"error":null}`。
- 当前实现（`apps/desktop/src/main/services/ankiService.ts`）已用：`deckNames`、`findNotes`、`notesInfo`、`modelNames`、`createModel`、`addNote`、`updateNoteFields`、`storeMediaFile`、`deleteMediaFile`。
- 本次要新增只读发现/校验：`modelFieldNames`、`modelFieldsOnTemplates`、`modelTemplates`、`modelStyling`。

## 关键 action（legacy v6）

| action | 参数 | 返回/行为 |
| --- | --- | --- |
| `deckNames` | — | 牌组名数组 |
| `modelNames` | — | 笔记类型名数组 |
| `modelFieldNames` | `modelName` | 字段名数组（按 ordinal） |
| `modelFieldsOnTemplates` | `modelName` | `{templateName: [questionFields, answerFields]}` |
| `modelTemplates` | `modelName` | `{templateName: {Front, Back}}` |
| `modelStyling` | `modelName` | `{css}` |
| `canAddNotes` | `notes` | 布尔数组；不下载媒体、不改集合 |
| `addNote` | `note` | 返回 note ID |
| `updateNoteFields` | `note` | null；未知字段忽略 |
| `storeMediaFile` | `filename, data/path/url, skipHash, deleteExisting` | 返回实际存储文件名 |
| `findNotes` | `query` | note ID 数组 |
| `notesInfo` | `notes`/`query` | `fields {value, order}` / `modelName` / `cards` |
| `sync` | — | 接受后返回 null；用 multi 等待最终完成 |
| `version` | — | AnkiConnect 版本 |

### addNote 重复参数

- `options.allowDuplicate` 默认 false。
- `options.duplicateScope`：`collection`（默认）或 `deck`；其他值报错。
- `duplicateScopeOptions.deckName`：重复检查用的牌组；空则用创建牌组。
- `checkChildren` / `checkAllModels` 默认 false。
- 字段是 HTML 字符串；省略的字段为空；未知附件字段忽略。
- 错误：`cannot create note because it is a duplicate`、`model was not found: NAME`、`deck was not found: NAME`。

## 市场格式调研结论

- Anki 原生导出：`.apkg` / `.colpkg`（ZIP + SQLite + 媒体）、CSV/TSV、纯文本；**没有独立的 note-type profile JSON/XML 标准**。
- Yomitan：Anki 配置保存在它自己的设置里，用 `{expression}`、`{reading}`、`{sentence}`、`{audio}` 等字段标记；不是可分享的独立 profile 文件。
- genanki：可以加载“template JSON”，但那是 Python 库自己的模型输入，包含完整 fields/templates/CSS，不是 Anki 标准，也不适合作为跨语言共享格式。
- 因此：自定一个**最小、角色化、只含意图**的 JSON schema 是合理的；不建议 XML（没有现成消费方，解析/校验成本翻倍）。
- 参考：Yomitan 的字段角色（expression/reading/sentence/audio）+ 本项目的语言中立角色（word/wordReading/sentence/sentenceReading/sentenceTranslation/sentenceAudio）。

## 只读校验策略

- 导入/应用 profile 时：
  1. `modelNames` 确认笔记类型存在。
  2. `modelFieldNames` 确认角色字段存在、槽位数量一致。
  3. `modelFieldsOnTemplates` 确认字段真的出现在某张卡片的正/背面。
  4. `modelTemplates` 检查模板过滤器：`{{furigana:}}` / `{{kana:}}` / `{{kanji:}}` / `{{text:}}` / `{{cloze:}}`。
  5. `modelStyling` 检查 `<b>/<strong>` 是否被重置/染色（只做提示，不修改）。
- 任何一项不成立：返回 warning，让用户手动映射；不静默写错字段。
- 不调用 `createModel` / `updateModelTemplates` / `updateModelStyling` 修改用户笔记类型。

## 安全与运行时边界

- profile 是数据，不包含可执行 HTML/CSS/JS；导入时按 JSON Schema 校验。
- 字段名必须与实时 `modelFieldNames` 精确匹配；不做模糊写入。
- 不做远程 profile 下载/云同步；导入由用户显式选择文件。
- 应用运行时不调用 LLM；make-skills 的 skill 只生成静态 profile，由应用导入时再校验。

## 参考

- https://git.sr.ht/~foosoft/anki-connect/blob/master/API_LEGACY.md
- https://ankiweb.net/shared/info/2055492159
- https://yomitan.wiki/anki/
- https://www.ncnynl.com/docs/cn/anki/getting-started.html
