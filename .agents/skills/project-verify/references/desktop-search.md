# 搜索召回 / 跨语言

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 改搜索 UI 或结果结构：跑 **`pnpm check:search-recall`**（召回候选 golden 逐位比对，权威来源；ADR-0039）。实机回归词摘要：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`（词表真相在 `tests/check-search-recall.mjs`）。
- 改跨语言/汉字搜索：同样先过 `pnpm check:search-recall`（摘要：`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`），并确认日语汉字查询的 token 展示为日语词性/读音（ADR-0009）。
- 改英语 lemma 召回（ADR-0063）：`pnpm check:search-recall` 的英语探针必须覆盖 `build → built`、`angel → angels`、`better → good`、`rose → rose/rise`、`saw → saw/see`；实机词汇搜索 `build` 能看到 `built`，`angel` 能看到 `angels`，`rose` 同时保留花与 `rise` 两义；原文搜索 `build` 仍只做字面匹配。
- 改 token 级混合语种（ADR-0072）：日文混排行里的 en token 必须能被英语 lemma 命中并保留
  `token.lang='en'`；日语查询不得误命中这些 token。回归入口
  `packages/search/tests/mixed-language.test.ts` 与 `pnpm check:search-recall`。
- 改搜索分页 / 结果展示（ADR-0055）：确认第 1 页 `已显示 X / Y` 的 Y 来自后端 `page.totalHits`；「显示更多」按 `page.nextCursor` 追加、无重复且歌组完整；从其它顶层视图返回保持滚动与选中、不重发第 1 页；原文模式同样翻页。包层 parity 由 `packages/search/tests/paging.test.ts` 钉住，改排序/召回仍须跑 `pnpm check:search-recall`。
- 改搜索结果词汇命中的渲染（ADR-0064）：必须按 `rawText` 渲染并保留空格 / 标点 / 大小写，只对命中 token 加高亮；英语不得出现 `Learnhowtoletyougo` 粘连。回归入口 `apps/desktop/tests/search-highlight.test.mjs`；实机搜索 `learn` 时确认 `Your kindness I'd yet to learn`、`Learn how to let you go` 等句子空格正确，日语原文标点同样保留。
- 通用设置「搜索历史上限」：输入框失焦或回车即夹紧到 1–100、按词汇 / 原文两种模式裁剪历史并持久化；页面不再有「应用」按钮。回归入口 `apps/desktop/tests/settings-section-navigation.test.mjs`；实机确认改值后失焦即写入 `okashi:desktop-settings`。
