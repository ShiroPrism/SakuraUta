# 5mdld 制卡高亮与笔记类型发现

## Goal

让 5mdld 卡组的制卡在真实 Anki 中正确：自动识别当前笔记类型，不再自建伪模板；把目标词注音与 `<b>` 高亮写进 `SentFuriganaN`；追加时同步更新注音字段；目标词找不到时出卡并警告。

## Requirements

1. 笔记类型发现
   - 从 `modelNames` + `modelFieldNames` 识别 `eggrolls-JLPT10k-v3*`：必须包含 `VocabKanji`、`SentKanji1..4`、`SentFurigana1..4`、`SentAudio1..4`、`SentDefSC1..4`；名称匹配 `^eggrolls-JLPT10k-v3(\.\d+)?$` 仅用于排序，版本高者优先。
   - 设置值为空 → 自动发现；设置值存在 → 必须使用它，找不到则报错并列出候选。
   - **删除 `createModel` 伪模板路径**；缺失模型时不创建任何笔记类型。
2. 注音与高亮
   - 新增纯函数：输入 rawText、tokens、目标词 base、输出 Anki 注音串（`漢字[かんじ]`）与目标词 `<b>`。
   - 匹配目标词用 token 的 base/surface 序列，支持活用形；命中所有出现。
   - `SentKanjiN` 写纯文本；`SentFuriganaN` 写注音 + `<b>`。
   - 不修改用户模板/CSS。
3. 追加
   - 找第一个空 `SentKanjiN`，同时写 `SentFuriganaN`、`SentDefSCN`、`SentAudioN`。
4. 失败反馈
   - 目标词未在选中例句中出现：仍出卡，`AnkiSubmitResult.warnings` 含“未在例句中找到目标词，已出卡但未高亮”。
   - 新词笔记：`VocabPoS` 有 token pos 则写入；`VocabDefSC` 不自动填，返回“新词未带释义”警告。
5. 兼容现有不变量
   - 音频切片/电平/`storeMediaFile` 返回名/回滚不变；业务仍走 `POST /api/anki/cards`。

## Acceptance Criteria

- [ ] 真实 5mdld 笔记类型上新建卡片：`notesInfo` 的 `SentFurigana1` 含 `[` `]` 与目标词 `<b>`；背面目标词颜色与卡组 CSS 一致；正面不依赖 `markWords` 也有正确数据。
- [ ] 同词追加：写入下一个空槽的 `SentKanjiN` 与 `SentFuriganaN`；已存在槽位不变。
- [ ] 模型缺失：返回可行动错误；AnkiConnect 无 `createModel` 调用。
- [ ] 目标词不在例句：卡片创建成功，结果含 warning。
- [ ] 笔记类型 v3.5 自动识别成功；设置页/结果消息可见实际使用的模型名。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build` 通过。
- [ ] 真实 Anki E2E 使用临时牌组，结束后删除笔记/媒体/牌组；证据写回任务目录。

## Non-goals

- 通用 profile/字段映射（B）。
- 自动填释义、单词音频、音调。
- 修改卡组模板/CSS。
- 多语言。

## Dependencies

- 无。先于 B/C。
- 证据：`.trellis/tasks/11-11-anki-profile-engine/research/anki-5mdld-template-highlight.md`、`current-anki-implementation.md`。
