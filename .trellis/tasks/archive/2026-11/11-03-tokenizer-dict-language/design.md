# 设计：分词调试页「词典即语种」

## 1. 语义与边界

- **调试页专用**：强制语种只由 `POST /api/tokenize` 注入；索引入库/富化、搜索、CLI 均不传该上下文，行为保持 ADR-0010 现状。
- **单一真相**：语种路由仍只由 `detectLanguage` 决定。新增 `LanguageContext.forcedLanguage`，作为最高优先级输入；不在 desktop / renderer 另写词典→语言的判断分支。
- **纯符号/空白仍为 `null`**：强制语种只接管「含语言字符（假名/谚文/汉字/拉丁）」的行；空行与纯符号行继续不产生 token。
- **词典选择即语种**：所选词典的 `language` 字段（ja/ko/zh）就是整段强制语种；英语没有受管词典，不在本次范围。

## 2. 数据流

```
renderer：词典下拉选择 id（或「当前词典」= ''）
  → POST /api/tokenize { text, previewDictionary? }
  → handleTokenize
      spec       = findTokenizerDictionary(previewDictionary)   // 未知 id → undefined，回落生效词典
      selectedId = spec?.id ?? currentJaDictKind
      language   = spec?.language ?? 'ja'
      jaPreview  = spec?.language === 'ja' && selectedId !== currentJaDictKind
      target     = jaPreview ? getPreviewAnalyzer(selectedId) : analyzer
      contexts   = sourceLines.map(() => ({ forcedLanguage: language }))
      batches    = target.analyzeBatch(sourceLines, contexts)
  → engine { mode, dictionary: selectedId, language, previewDictionary: jaPreview ? selectedId : null }
```

- `jaPreview` 保留 ADR-0020 的「试跑」语义：只有「选了非生效的日语词典」才提示索引未重建。
- zh/ko 选择走共享 `WorkerAnalyzer`（中/韩词典本就按固定目录懒加载），不新建试跑分析器，不额外占内存。
- 未安装的中/韩词典不会出现在下拉；若构造请求绕过 UI，已知 id 仍会被接受并按该语种路由，词典缺失时由 `tokenizeAs` 现有兜底逻辑输出 fallback token（与既有日语试跑对缺失词典的处理一致，不新增校验层）。

## 3. `packages/jp-nlp` 变更

### `language.ts`

```ts
export interface LanguageContext {
  songPrimary?: LanguageCode | null;
  /** 分词调试页强制语种（仅调试页使用；索引/搜索不得设置）。 */
  forcedLanguage?: LanguageCode | null;
}
```

`detectLanguage` 首段：

```ts
const forced = context?.forcedLanguage;
if (
  forced &&
  (containsKana(normalized) || containsHangul(normalized) || containsHan(normalized) || containsLatin(normalized))
) {
  return forced;
}
// 其余原规则不变
```

理由：
- `tokenizeLine` / `tokenizeFallback` 已经消费 `detectLanguage`，改一处即可覆盖正常与兜底两条路径。
- 不改变 `detectSongPrimaryLanguage` / `isLikelyJapaneseText` 等纯函数。

### `worker-analyzer.ts`

LRU 缓存 key 必须带强制语种，避免同一文本先按 zh 缓存、再按 ja 请求时命中错误结果：

```ts
function cacheKeyFor(cleaned: string, context?: LanguageContext | null): string {
  const forced = context?.forcedLanguage ? `force:${context.forcedLanguage}::` : '';
  const primary = context?.songPrimary ? `${context.songPrimary}::` : '';
  return forced + primary + cleaned;
}
```

worker 协议无需改动：`analyzeBatch` 已透传 `contexts`。

### 测试（`packages/jp-nlp/tests/lindera.test.ts`）

- `detectLanguage('金輪際', { forcedLanguage: 'ja' }) === 'ja'`
- `detectLanguage('金輪際まで夢の中で', { forcedLanguage: 'zh' }) === 'zh'`（强制覆盖假名）
- `detectLanguage('Hello world', { forcedLanguage: 'ja' }) === 'ja'`
- `detectLanguage('…', { forcedLanguage: 'ja' }) === null`（纯符号不接管）
- `detectLanguage('食べる', { forcedLanguage: 'ko' }) === 'ko'`
- `tokenizeFallback('金輪際', { forcedLanguage: 'ja' })` 的 token `lang === 'ja'`（兜底路径同样受控）

## 4. `apps/desktop` 变更

### `src/main/services/searchRuntime.ts`

- 引入 `findTokenizerDictionary`（`@okashi/jp-nlp`），替换 `isConfigurableTokenizerDictionary`。
- `handleTokenize` 按第 2 节组装 `contexts` 与 `engine`。
- 空文本分支的 `engine` 也补 `dictionary` / `language`（按当前生效词典，`previewDictionary` 仍为 null）。

### `src/shared/types/tokenize.ts`

```ts
engine: {
  mode: 'normal';
  /** 本次实际使用的词典 id。 */
  dictionary: string;
  /** 本次整段强制语种。 */
  language: TokenLang;
  /** 日语试跑词典 id；非日语词典或未试跑为 null（ADR-0020 语义）。 */
  previewDictionary: string | null;
};
```

`TokenizeApiRequest.previewDictionary` 注释更新：从「日语候选词典试跑」扩展为「用该词典解析本页全部文本；词典语种决定整段路由；日语非生效词典同时是索引试跑」。

### `src/renderer/composables/useTokenizer.ts`

- `previewOptions` 类型改为 `Array<{ id: string; label: string; language: 'ja' | 'ko' | 'zh' }>`。
- `loadPreviewOptions` 过滤条件改为 `item.installed && item.available`（去掉 `configurable`），保留「只列跑得起来的词典」原则。
- `isPreviewing` 增加语言条件：`selected.language === 'ja' && id !== effectiveDictionary`；zh/ko 不触发「索引未重建」提示。
- 其余竞态 / 零副作用逻辑不变。

### `src/renderer/views/TokenizerView.vue`

- 输入说明改为「按行切分，整段按所选词典的语种解析」。
- 下拉 `aria-label` 改为「分词词典」；选项仍为「当前词典（X）」+ 已安装列表。
- 摘要行增加 `词典 = {{ result.engine.dictionary }}`、`语种 = {{ result.engine.language }}`。
- 「试跑」提示文案仅保留在日语候选词典场景；zh/ko 不显示该提示。
- 注释更新：下拉现在同时承担「日语词典试跑」与「调试语种选择」两种用途。

### 测试

- 桌面端没有 `handleTokenize` 的注入点（模块级 analyzer 依赖 Electron 启动链），本次不新增 desktop 单测；引擎路由由 jp-nlp 测试覆盖，接线由实机验证覆盖。

## 5. 文档与版本

- `.agents/skills/project-verify/references/desktop-tokenizer.md`：
  - 「语言徽标随词典走」；纯汉字行在日语词典下必须是 `ja`（回归点）。
  - 纯符号/空行仍无 token。
  - 日语候选词典 → 试跑提示；zh/ko → 无重建提示；非法 id 回落生效词典。
- `change-log/0.60.2.md`：记录行为变化与验证结果。
- `package.json` 与 `apps/desktop/package.json` 版本升到 `0.60.2`。

## 6. 风险与回滚

- **行为变化**：调试页不再逐行展示 ja/ko/zh/en 自动路由；选了日语词典后拉丁行也走日语（可能出 unknown token）。已由用户确认接受。
- **缓存正确性**：LRU key 必须包含 `forcedLanguage`，否则同一文本跨语种会串结果；实现时同步补测试或至少代码审查确认。
- **作用域泄漏**：`forcedLanguage` 不得出现在 indexer / search 的调用点；grep 校验只允许 `searchRuntime.handleTokenize` 构造。
- **回滚**：纯代码变更，无 schema/数据迁移；回滚 commit 即可。已生成的 `lyric_tokens` / `line_token_cache` 不受影响。

## 7. 被否决方案

- **复用 `songPrimary` 而不是新增字段**：只能覆写「纯汉字行」，无法满足「整段都按词典语种」，且单行纯汉字粘贴仍会判 zh。
- **新增 `WorkerAnalyzer.analyzeBatchAs` + worker 协议**：现有 `contexts` 通道已覆盖逐行路由，扩协议属重复实现。
- **renderer 侧按词典 id 判断语种**：会把路由规则复制到第二处，违反 ADR-0017 / ADR-0010 的单一真相约束。
- **设置页直接改 ko/zh 的 `configurable`**：会污染索引侧的「可选词典」语义；调试页只是消费已安装状态。
