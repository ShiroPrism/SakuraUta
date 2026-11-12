# COLORS `変える` 注音错位排查

日期：2026-11-11
用户报告：从 COLORS 添加 `変える` 后，Anki 实机平假名注音位置错乱。截图来自既有 5mdld 笔记（`VocabPoS=他動2`、释义来自卡组），不是新建词条。

## 关键结论（用户手动验证）

5mdld 的句子规则是：**每个带注音的词/高亮组前必须有一个空格**，Anki 的 `{{furigana:}}` 才能把 ruby 对齐到正确的 base。用户手动修正后的字段是：

```text
自分[じぶん]を 世界[せかい]さえも <b>変え[かえ]</b>てしまえそうな 瞬間[しゅんかん]はいつもすぐそばに
```

之前“把所有空格去掉”的方向是错的；正确的是“去掉原文空白，再在每个注音 token/高亮组前插入一个空格”。

## 实际字段（AnkiConnect `notesInfo`，noteId 1736762891908）

- `SentFurigana1`（卡组原句）：
  `旅行[りょこう]の 日程[にってい]を<b> 変[か]え</b>ました`
- `SentFurigana3`（APP 追加的 COLORS 句，修复前）：
  `自分[じぶん]を 世界[せかい]さえも<b>変え[かえ]</b>てしまえそうな瞬間[しゅんかん]は いつもすぐそばに`
- 两处都缺少正确的注音前置空格：`を<b>` 前没有空格、`も<b>変え` 前没有空格、`な瞬間` 前没有空格。

## 修复

- `packages/jp-nlp/src/anki-furigana.ts` 的 `buildAnkiSentenceText`：
  1. `anki-furigana` 语法去掉原文空白，但保留标点；
  2. 在**每个带汉字读音的 token**前插入一个空格；若 token 属于高亮组，空格插在 `<b>` 前；
  3. `html-ruby` / `plain` / `bold` 仍保留原始空格；
  4. 无 token 的兜底保留原文空格（没有注音可生成，不能抹掉整句空白）。
- 新增 COLORS golden（用户手动修正串逐字一致）；更新 5mdld 组装/新建/追加测试。

## 验证

- `packages/jp-nlp`：113 tests，0 fail。
- `pnpm check:renderer`：425 tests，424 pass，0 fail，1 skip。
- 真实 Anki `manual-anki-e2e.mjs`：
  - 新建：`SentFurigana1 = 麻婆[まーぼー] <b>茄子[なす]</b>`
  - 追加：`SentFurigana2 = お <b>茄子[なす]</b>を 食べた[たべた]`
  - 临时笔记/牌组已清理。
- `pnpm --filter @okashi/desktop build` + `pnpm check:architecture` 通过。

## 现有笔记

- 用户已手动修正 noteId 1736762891908 的注音并确认显示正常；无需应用再改真实 Anki 数据。
