# 搜索召回 / 跨语言

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 改搜索 UI 或结果结构：跑 **`pnpm check:search-recall`**（召回候选 golden 逐位比对，权威来源；ADR-0039）。实机回归词摘要：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`（词表真相在 `tests/check-search-recall.mjs`）。
- 改跨语言/汉字搜索：同样先过 `pnpm check:search-recall`（摘要：`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`），并确认日语汉字查询的 token 展示为日语词性/读音（ADR-0009）。
