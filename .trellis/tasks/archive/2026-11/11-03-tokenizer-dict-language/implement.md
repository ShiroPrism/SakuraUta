# 执行计划：分词调试页「词典即语种」

## 前置

- 任务：`.trellis/tasks/11-03-tokenizer-dict-language`
- 关键约束：强制语种只在调试页；索引/搜索/缓存口径不变。

## 步骤

### S1. 引擎：`LanguageContext.forcedLanguage`（packages/jp-nlp）

- [ ] S1.1 `packages/jp-nlp/src/language.ts`
  - `LanguageContext` 增加 `forcedLanguage?: LanguageCode | null`，注释标明「仅分词调试页」。
  - `detectLanguage` 在原有规则前处理：`forcedLanguage` 存在且文本含假名/谚文/汉字/拉丁时，直接返回它；纯符号/空白仍 `null`。
- [ ] S1.2 `packages/jp-nlp/src/worker-analyzer.ts`
  - `cacheKeyFor` 增加 `force:<lang>::` 前缀，避免同一文本跨语种命中错误缓存。
- [ ] S1.3 `packages/jp-nlp/tests/lindera.test.ts`
  - 补强制语种用例（ja 覆写汉字/拉丁；zh/ko 覆写假名；纯符号仍 null）。
  - 补 `tokenizeFallback` 在 forced 下的 `lang` 断言。

**验证**：`pnpm --filter @okashi/jp-nlp test`（或 `pnpm test`）。

### S2. 主进程：`handleTokenize` 组装强制语种（apps/desktop）

- [ ] S2.1 `apps/desktop/src/shared/types/tokenize.ts`
  - `engine` 增加 `dictionary: string`、`language: TokenLang`。
  - 更新 `previewDictionary` 的请求/响应注释。
- [ ] S2.2 `apps/desktop/src/main/services/searchRuntime.ts`
  - 引入 `findTokenizerDictionary`，移除 `isConfigurableTokenizerDictionary`。
  - 组装 `selectedId` / `language` / `jaPreview` / `target` / `contexts`。
  - 空文本返回的 `engine` 也带 `dictionary` / `language`。
  - `previewDictionary` 响应字段仍只表示「日语试跑」。

**验证**：`pnpm --filter @okashi/desktop typecheck`。

### S3. 渲染层：下拉与展示（apps/desktop）

- [ ] S3.1 `useTokenizer.ts`
  - `previewOptions` 带 `language`；过滤条件改为 `installed && available`。
  - `isPreviewing` 仅在「日语候选词典」时为真。
- [ ] S3.2 `TokenizerView.vue`
  - 输入说明、下拉 `aria-label`、试跑注释更新。
  - 摘要行展示 `engine.dictionary` / `engine.language`。
- [ ] S3.3 `useViewBindings.ts` 若类型变化导致不兼容，同步更新（预计无需逻辑改动）。

**验证**：`pnpm --filter @okashi/desktop typecheck` + `pnpm --filter @okashi/desktop build`。

### S4. 文档与版本

- [ ] S4.1 `.agents/skills/project-verify/references/desktop-tokenizer.md`：更新语言徽标、纯符号、试跑/调试语种、零副作用条目。
- [ ] S4.2 `change-log/0.60.2.md`：按既有格式记录行为变化与验证证据。
- [ ] S4.3 `package.json`、`apps/desktop/package.json` 版本 → `0.60.2`。

### S5. 全量验证

```bash
pnpm check:architecture
pnpm typecheck
pnpm test
pnpm --filter @okashi/desktop build
```

实机（dev 实例，改 main 后必须重启）：

- [ ] 选 SudachiDict → 示例四行全部 `ja`；第 4 行「金輪際」= こんりんざい / 名詞。
- [ ] 选非生效日语词典 → 试跑提示出现，行仍 `ja`。
- [ ] 选 CC-CEDICT（需已安装）→ 全部 `zh`，无试跑提示，摘要显示词典/语种。
- [ ] 选 ko-dic（需已安装）→ 全部 `ko`。
- [ ] 单行「金輪際」+ 日语词典 → `ja`。
- [ ] 纯符号行/空行仍无 token，行号对齐。
- [ ] 零副作用：操作前后 `song_lyrics` / `lyric_tokens` / `line_token_cache` 行数与 `/api/library-revision` 不变。
- [ ] 搜索、播放、词频统计无回归。

若改 `packages/*` 后要在桌面端验证，先 `pnpm build`（包间解析走 `dist`）。

## 审查门

- 强制语种构造点只允许在 `searchRuntime.handleTokenize`；grep `forcedLanguage` 不得出现在 indexer / search / CLI 调用点。
- LRU key 必须包含强制语种。
- 不允许在 renderer 复制「词典 id → 语种」判断（`previewOptions` 只用状态接口返回的 `language` 做展示与提示判断）。

## 回滚点

- S1 完成后即可独立回滚（纯函数与缓存键）。
- S2 是行为切换点：回滚后调试页恢复逐行检测。
- S4 的 change-log / 版本号最后写入，避免中途版本号漂移。
