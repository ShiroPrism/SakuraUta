# 5mdld 卡组模板与目标词高亮机制

日期：2026-11-11

## 来源

- 仓库：https://github.com/5mdld/anki-jlpt-decks
- 模板目录：`deck-source/templates/`
- 数据：`deck-source/notes.csv`
- 本地临时副本：`%TEMP%/anki-research/`（仅取证，不提交）

## 笔记类型与字段

- 当前 `notes.csv` 第一列（`#notetype column:1`）为 `eggrolls-JLPT10k-v3.5`。
- 第二列（`#deck column:2`）示例：`eggrolls-JLPT10k-v3.5::3-N3::3-低频`。
- 字段 36 个，顺序与 `apps/desktop/src/main/services/ankiService.ts` 的 `EGGROLLS_FIELDS` 一致：
  `NoteID, VocabKanji, VocabPitch, VocabPoS, VocabFurigana, VocabDefSC, VocabDefTC, VocabPlus, VocabAudio, SentType1-4, SentKanji1-4, SentFurigana1-4, SentDefSC1-4, SentDefTC1-4, SentAudio1-4, Order, Alt1, Alt2`。
- 一条真实示例（`notes.csv` 第一条数据）：
  - `VocabKanji=なす`
  - `VocabFurigana=なす`
  - `SentKanji1=麻婆茄子`
  - `SentFurigana1=麻[マー] 婆[ボー]<b> 茄子[なす]</b>`
  - `SentDefSC1=麻婆茄子`
  - `SentAudio1=[sound:voicepeak-0-麻婆茄子-260524.mp3]`

## 模板渲染

- 正面（`*-front.html`）：
  - `{{#SentFurigana1}}{{kanji:SentFurigana1}}{{/SentFurigana1}}`
  - `{{^SentFurigana1}}{{kanji:SentKanji1}}{{/SentFurigana1}}`
  - 即 SentFurigana 存在时优先用它，否则退回 SentKanji。
- 背面（`*-back.html`）：
  - `{{#SentFurigana1}}{{furigana:SentFurigana1}}{{/SentFurigana1}}`
  - `{{^SentFurigana1}}{{furigana:SentKanji1}}{{/SentFurigana1}}`
- CSS（`eggrolls-JLPT10k-v3.5-styles.css`）：
  - `.SentFurigana b, .SentFurigana strong { color: var(--fg-highlight-orange); }`
  - `.SentKanji` 使用 `--fg-subtle`；`.SentKanji span` 强制继承颜色/字重。
  - `.card b, .card strong` 把字重重置为 inherit。
- 正面 `markWords()`：
  - 用 `cleanWord()` 的片段构造正则，把匹配包成 `<strong>`。
  - 若元素内已有 `b, i, u, span, strong`，整段跳过。
  - 正面 `.SentKanji` 没有给 `strong` 染色的规则，且 `.card strong` 重置字重，所以正面的 `<strong>` 在实机上不可见。
- 结论：**可靠的目标词高亮是写卡时把注音和目标词 `<b>` 预埋进 `SentFuriganaN`**，由背面 `{{furigana:...}}` + CSS 呈现；不要依赖正面 `markWords()`。

## 对我们实现的影响

1. 写新笔记时必须同时写 `SentKanjiN`（纯文本）与 `SentFuriganaN`（Anki 注音语法 + 目标词 `<b>`）。
2. 追加例句时必须更新同一槽位的 `SentFuriganaN`，不能只更新 `SentKanjiN`。
3. 注音语法用 `漢字[かんじ]`，与卡组源数据一致；模板的 `kanji:` / `furigana:` 过滤器就是为它设计。
4. 目标词匹配应基于分词 token 的 base/surface，而不是对 `baseForm` 做字符串替换；这样能覆盖活用形。
5. 不修改用户模板/CSS；高亮颜色由卡组自己的 `.SentFurigana b` 规则提供。
6. 当前应用默认 `eggrolls-JLPT10k-v3` 已落后于 `v3.5`；不能再用名字硬编码或 `createModel` 伪模板。

## 复现命令

```bash
curl -L -sS -o zh-ja-front.html "https://raw.githubusercontent.com/5mdld/anki-jlpt-decks/main/deck-source/templates/eggrolls-JLPT10k-v3.5-%E4%B8%AD-%E6%97%A5-front.html"
curl -L -sS -o styles.css "https://raw.githubusercontent.com/5mdld/anki-jlpt-decks/main/deck-source/templates/eggrolls-JLPT10k-v3.5-styles.css"
curl -L -sS -r 0-300000 -o notes-head.csv "https://raw.githubusercontent.com/5mdld/anki-jlpt-decks/main/deck-source/notes.csv"
```
