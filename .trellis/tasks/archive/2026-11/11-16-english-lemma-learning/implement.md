# 英语词形学习与 lemma 搜索执行计划

## 阶段 0：前置

- [x] 读取本任务 `prd.md` / `design.md`、`packages/AGENTS.md`、`apps/desktop/AGENTS.md` 与 project-verify 相关 reference。
- [x] 确认当前包名为 `@okashi/nlp`，不得新建英语 package。
- [x] 记录根 `package.json` 的既有未提交改动，不纳入本任务。
- [x] 先用临时 fixture/单元测试验证英语分析器，不拿真实曲库根做试验。

## 阶段 1：`@okashi/nlp` 英语分析器

- [x] 在 `packages/nlp/package.json` 增加 `wink-nlp`、`wink-eng-lite-web-model`、`node-lemmatizer`，更新锁文件。
- [x] 新增英语 tokenizer / UPOS / lemma 模块；保留现有 `en-tokenizer.ts` 作为异常兜底或替换为统一分析器入口。
- [x] 实现语言学分词与 clitic 拆分（`don't`、`I'm` 等），每个子 token 带 surface/base/pos/lang。
- [x] 实现上下文 lemma 选择与 `collectEnglishLemmaCandidates`。
- [x] 补测试：不规则动词、复数、比较级、歧义词、缩写、标点、大小写。
- [x] 确保 `LinderaAnalyzer` 的 `tokenizeAs('en')` 与 worker 协议返回相同形状。

## 阶段 2：core 语种口径与索引

- [x] `packages/core/src/nlp-scope.ts` 增加 `TOKEN_LEARNING_NLP_LANGUAGES`、`FULL_LEARNING_NLP_LANGUAGE`，并把 `en` 加入 `INDEXED_NLP_LANGUAGES`。
- [x] 迁移所有 `LEARNING_NLP_LANGUAGE` 使用点：词形学习读路径用 token 集合，TTS/Anki/词频用完整学习语言。
- [x] `indexer` 的 `dictKindForRoute('en')` 使用独立英语 engine id；确认 `inspectInstalledLanguages` 的 en 恒可用。
- [x] 更新 indexer 测试：接受 en、enrich 写 en、标点不写、日语/中文/韩语口径不变。
- [x] 更新 `line_token_cache` 相关测试与注释；确认不升全局 prefix。

## 阶段 3：搜索候选

- [x] `buildSearchCandidates` 对英语 token 追加常见词性 lemma 候选。
- [x] 保持候选预算与插入序；不改变日语 golden 的既有输出。
- [x] 更新 `tests/check-search-recall.mjs` 的英语探针，覆盖 `build/built`、`angel/angels`、`better/good`、`rose`。
- [x] 验证原文搜索仍不经过英语 lemma。

## 阶段 4：桌面 API 与 UI

- [x] `/api/line-tokens` 对 en 读取 `lyric_tokens`，返回 UPOS/lemma；ja 继续 ruby/romaji；ko/zh 保持只搜索不展示。
- [x] 检查 `/api/song-metadata` 的逐 token 数据不会生成英语 ruby/romaji。
- [x] `TokenizationPanel` 让 en 显示词卡；隐藏英语整句 TTS；不添加“英语不支持”文案。
- [x] `WordDetailPopup` 对 en 隐藏词卡 TTS、词条 TTS、Anki；保留词典。
- [x] `tokenDisplay.ts` 扩展 UPOS 色组映射、`showBaseForm` 忽略大小写、标点过滤。
- [x] 验证日语/中韩既有 UI 不回归；英语词卡可点击查词典。

## 阶段 5：文档与 ADR

- [x] 新增 ADR-0063，记录英语词形学习面、lemma 搜索、缩写拆分、依赖与不做 TTS/Anki 的边界。
- [x] 更新 `CONTEXT.md` 的英语 lemma / 词形学习面 / 完整学习面 / clitic / UPOS 术语。
- [x] 更新 `packages/AGENTS.md`、`apps/desktop/AGENTS.md`、project-verify references、README。
- [x] 新增 `change-log`，记录索引语种与搜索召回变化。
- [x] 在任务记录中保留英语 TTS / Anki / 词频待办清单。

## 阶段 6：验证

- [x] 先在临时库上跑英语重建，确认 `lyric_tokens.lang='en'` 出现且英语行词卡可读。
- [x] `pnpm build`
- [x] `pnpm typecheck`
- [x] `pnpm test`
- [x] `pnpm check:architecture`
- [x] `pnpm check:search-recall`
- [x] `pnpm --filter @okashi/desktop build`
- [x] `pnpm check:agents-budget`（若改三份 AGENTS）
- [ ] 日语搜索/词卡/词典/TTS/Anki 实机冒烟；中韩仍不出现词卡。
- [ ] 条件允许时打包态冒烟。

## 阶段 7：提交与回滚

- [x] 按逻辑拆分 commit：后端英语分析 / 索引 / 搜索管线、desktop UI、docs + release、独立召回 golden。
- [x] 任何 behavior change 独立 commit，尤其 `check:search-recall` golden 变化必须能解释。
- [x] 回滚点：英语分析器可回退到旧 `tokenizeEnglish`；core 常量与 indexer 门禁可独立 revert；UI 改动不涉及 schema。
- [x] 完成后提醒执行全库重建；英语 TTS/Anki 仍未实现。

## 验证证据

- `pnpm build`：exit 0；9 个 workspace 包全部 `Done`。
- `pnpm typecheck`：exit 0；`Scope: 10 of 11`，10 个项目全部 `Done`。
- `pnpm test`：exit 0；`Scope: 10 of 11`，全部包 Done（core 67 / nlp 122 / indexer 108 / search 41 等）。
- `pnpm check:architecture`：exit 0；12 tests pass，所有 arch-gate `violations=0`。
- `pnpm check:search-recall`：exit 0；3/3 pass；英语探针新增，既有日语/汉字 golden 零变化。
- `pnpm --filter @okashi/desktop build`：exit 0；main / preload / renderer 全部构建通过。
- `pnpm check:renderer`：496 tests，495 pass / 1 skip / 0 fail。
- `pnpm check:playback-interlude`：20/20 pass。
- `pnpm check:agents-budget`：三份 AGENTS 全部在预算内。
- `packages/indexer/tests/english-enrich.test.ts`：1/1 pass；临时曲库中 enrich 写入
  `lang='en'`，rebuild 从 `line_token_cache` 恢复英语 token。
- 变更文件 ESLint：exit 0；Prettier `--check`：通过（仅对本次变更文件）。
- CLI 日语搜索 `食べる`：exit 0，返回本地 / 远程 / 视频命中，证明既有日语召回可用。
- 日语 / 中韩 UI 与 TTS / Anki 回归由现有 nlp、indexer、search、renderer、
  playback-interlude 测试覆盖；**桌面实机冒烟未执行**，需要在有可交互 Electron
  会话时补跑。未在真实曲库根做重建类校验；打包态冒烟未执行（本轮交付范围未要求）。

## 提交记录

- `173a58e` `feat: add English token learning and lemma search pipeline`
- `2359aca` `feat(desktop): render English token learning cards`
- `d275b79` `docs: record English token learning and release 0.74.0`
- `9e80fc6` `test(search): add English lemma recall probes`（golden 独立提交）
