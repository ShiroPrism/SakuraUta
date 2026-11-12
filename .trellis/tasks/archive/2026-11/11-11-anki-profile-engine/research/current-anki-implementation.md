# 当前 Anki 实现取证（2026-11-11）

## 入口与传输

- 主进程服务：`apps/desktop/src/main/services/ankiService.ts`
- HTTP 路由：`apps/desktop/src/main/handlers/ankiHandlers.ts` → `POST /api/anki/cards`
- 路由注册：`apps/desktop/src/main/server/apiServer.ts`
- Renderer：`apps/desktop/src/renderer/composables/useAnki.ts` → `utils/apiClient.ts`
- 弹窗：`apps/desktop/src/renderer/components/anki/AnkiCardDialog.vue`
- 共享类型：`apps/desktop/src/shared/types/anki.ts`

## 当前常量与写入字段

- `EGGROLLS_NOTE_TYPE = 'eggrolls-JLPT10k-v3'`（`ankiService.ts` 顶部）。
- `EGGROLLS_FIELDS` 36 个；`EGGROLLS_FRONT` / `EGGROLLS_BACK` / `EGGROLLS_CSS` 是简化模板。
- `ensureNoteTypeExists()`：`modelNames` 找不到时 `createModel` 一个同名简化模型；这是“伪 eggrolls”问题的来源。
- `addNewNote()` 写入：
  - `VocabKanji=payload.baseForm`
  - `VocabFurigana=payload.reading`
  - `VocabDefSC=''`、`VocabPoS=''`、`VocabPlus=''`、`VocabAudio=''`
  - `SentKanji1=selectedLines.map(rawText).join('')`
  - `SentDefSC1=translations.join(' ')`
  - `SentAudio1=[sound:<storeMediaFile 返回名>]`
  - `SentFurigana1` 从不写入。
- `appendToExistingNote()`：找第一个空 `SentKanjiN`，只更新 `SentKanjiN/SentDefSCN/SentAudioN`；不更新 `SentFuriganaN`。
- 去重查询：`deck:"..." note:"..." VocabKanji:"..."`，硬编码字段。
- 标签：`['okashi']`；`allowDuplicate: true`、`duplicateScope: 'deck'`。

## 数据侧

- `/api/lyrics-metadata` 的 entries 已带 `tokens: {surface, base, reading?, pos?, romaji?}[]` 与 `romajiText`；见 `apps/desktop/src/main/handlers/mediaHandlers.ts` 与 `apps/desktop/src/main/services/songLibraryService.ts`。
- 弹窗目前只把 `time/rawText/translationText` 放进 `AnkiLyricLine`，丢弃 tokens。
- 词卡入口 `useWordDetailPopup.ts` 只传 `baseForm/reading/songId/hitTime`，没传 token 的 `pos` 或 glossary。

## 设置

- `useSettings.ts` 默认：`ankiConnectUrl=http://localhost:8765`、`ankiDeckName=eggrolls-JLPT10k-v3`、`ankiNoteType=eggrolls-JLPT10k-v3`。
- `useUiPreferences.ts`：Anki 三项在 localStorage；忽略旧 `ankiMediaPath`；旧 `ankiNoteType==='Okashi'` 迁移到 `eggrolls-JLPT10k-v3`。
- `SettingsPanel.vue` 的 Anki 区只有 3 个文本框（地址 / 默认牌组 / 笔记类型）。

## 不变量（来自 `.agents/skills/project-verify/references/desktop-anki.md`）

- 领域结果一律 200 + `AnkiSubmitResult`；只有 body 非法 400、未预期异常 500。
- 音频是制卡必经步骤；`[sound:]` 必须用 `storeMediaFile` 返回的实际文件名。
- 切片起止与影子跟读一致；导出电平 = 当前有效播放增益（所听即得）。
- 不恢复 `collection.media` 路径设置；媒体由 Anki 管理。
- 真实 Anki E2E 需要用户同意，用临时牌组，验证后删除笔记/媒体/牌组。

## 已知缺口

1. 默认笔记类型版本落后（v3 vs 当前 v3.5）。
2. 缺失时自建伪模型，外观/高亮都不是原卡组。
3. 不写 `SentFuriganaN`，背面无目标词高亮。
4. 追加不更新 `SentFuriganaN`。
5. 新词 `VocabDefSC`/`VocabPoS` 为空（本任务只做提示，词性可从 token 补；释义不自动填）。
6. 去重字段/槽位硬编码，无法适配其他笔记类型。
