# 执行计划：Token 级混合语种工程

> 启动门禁：本文件与 `design.md`、`prd.md` 经用户批准后，才执行
> `python ./.trellis/scripts/task.py start 11-20-token-level-mixed-language`。
> 项目未发布，不做旧库回填/双读兼容。

## 0. 基线与保护

- [ ] 记录当前 `pnpm typecheck`、`pnpm test`、`pnpm check:search-recall` 基线。
- [ ] 只在临时夹具上做混合行探针，不拿真实曲库根作为失败输入。
- [ ] 确认上一任务 `word-stats` 统计 cohort 与标题行过滤仍在；不要回退。

## 1. NLP 混合分段

- [ ] 在 `packages/nlp` 增加混合脚本分段纯函数与测试：
  - 纯 ja/en 行输出不变；
  - 日文+拉丁混排按顺序产出 ja/en token；
  - `analyzeEnglish()` 处理拉丁段，英语 UPOS/lemma、无 reading；
  - 标点/空白不产生歌词 token；
  - `forcedLanguage` 调试模式不启用混合分段。
- [ ] `LinderaAnalyzer.tokenizeAs()` / `tokenizeFallback()` 共用分段入口。
- [ ] `analyzeForSearch()` 保持查询行级路径；如实现需要改变，先更新设计并跑召回 golden。
- [ ] 更新 `handleTokenize()` 的行 `lang` 计算，不再取 `tokens[0].lang`。

## 2. Indexer 写入与缓存

- [ ] `lineTokenKey` 加入混合路由版本与英语 analyzer engine id；旧 key 不命中。
- [ ] `buildRecordsFromTokens`、`enrichTokens`、rebuild、remote projection 全走同一 token
      输出；不复制分段/语言判定。
- [ ] 加测试：混合行写 `lyric_tokens` 为 ja+en；重复 rebuild 幂等；旧缓存不能恢复整行 ja。
- [ ] 确认 stage-one fallback 不把混合 token 写成 `unknown` 真 token 的污染。

## 3. Search / Stats

- [ ] `readLearningLineTokenRows` 对 ja/en 行返回混合 token；行语言仍由路由决定。
- [ ] 检查 `metadataRomaji`、`readPerTokenDataByTime`：romaji/furigana 只取 ja token。
- [ ] 英语词频派生表纳入混合行 en token；日语榜继续过滤；测试 `songCount/tokenCount/totals`。
- [ ] 搜索：英语 lemma 命中混排行，日语搜索无错误命中；跑 `pnpm check:search-recall`。

## 4. Desktop 学习面

- [ ] `/api/line-tokens` 返回行路由 + 混合 token；词卡根据 token.lang 加载释义与 TTS。
- [ ] Anki 例句仍使用原日文行；目标词/高亮使用英语 token surface。
- [ ] 验证整句 TTS/语法仍按行路由，词级 TTS 按 token。
- [ ] 更新 renderer 只读展示/测试，不在 renderer 复制 NLP 或语言映射。

## 5. 文档与 ADR

- [ ] 新增 ADR-0072（或修订 ADR-0008/0010/0013）：定义 `Token.lang = token 自身语言`，
      行路由语种独立，缓存/重建/学习面规则。
- [ ] 更新 `docs/glossary.md`、`CONTEXT.md`、`change-log/0.81.0.md`（或当前未发布版本）。
- [ ] 更新 `project-verify` 的 packages/desktop-index/desktop-search 参考。

## 6. 验证

- [ ] `pnpm typecheck`
- [ ] `pnpm test`
- [ ] `pnpm check:renderer`
- [ ] `pnpm check:architecture`
- [ ] `pnpm check:search-recall`
- [ ] `pnpm check:lyrics-grammar`
- [ ] `pnpm check:subtitle-pairing`
- [ ] `pnpm check:app-shell`
- [ ] `pnpm check:prototype-pages`
- [ ] `pnpm check:corpus-revision`
- [ ] `pnpm --filter @okashi/desktop build`
- [ ] `pnpm package:desktop` + `pnpm check:packaged-desktop`
- [ ] 真实库全量 rebuild + enrich；核对日语/英语词频、搜索结果、line-tokens。
- [ ] Electron 实机：混排行词卡、词级 TTS、Anki、整句 TTS/语法、控制台无应用 error。

## 7. 回滚点

- 每个包阶段完成可单独回滚。
- 若 NLP 分段破坏日文边界：回退 NLP 分段，保留统计 cohort/标题行修复，不触碰现有词频页。
- 若课程/学习面无法同时承载 ja/en：暂停 desktop 词卡接线，先保留索引 token 与英语词频，
  以明确 ADR 记录分阶段交付。
