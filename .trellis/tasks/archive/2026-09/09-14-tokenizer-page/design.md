# 技术设计：Lindera 分词页面

## 1. 边界

| 层 | 职责 | 本任务是否触碰 |
|---|---|---|
| `packages/jp-nlp` | 分词引擎、语种路由、读音/罗马音、词典资产 | ❌ 零改动（R7.3） |
| `main/services` | 落库、索引、派生缓存归属 | ❌ 零改动（R7.1/R7.2） |
| `main/handlers` + `main/server` | 新增一个只读 HTTP 端点 | ✅ 新增 `tokenizeHandlers.ts` + 注册 1 行 |
| `shared/types` | 请求/响应契约 | ✅ 新增 `tokenize.ts`，`tokenization.ts` 加 1 个可选字段 |
| `preload` / `env.d.ts` / IPC | 桥接 | ❌ 零改动（走 HTTP） |
| `renderer` | 输入、展示、词典联动 | ✅ 新增 1 视图 + 2 展示组件 + 2 composable + 1 util；改 4 处注册点 + 2 处重构 |

**关键结论**：本功能的所有"新能力"都落在 `main/handlers` 与 `renderer`，引擎侧一行不动。这是"首版不扩 worker 协议"这个决策换来的最大红利。

## 2. 数据契约

### 2.1 请求

```
POST /api/tokenize
Content-Type: application/json

{ "text": "食べる、走る。\nまだ\n\nHello world" }
```

- 只接受 `POST`；非 POST 或路径不匹配时 handler 返回 `false`，交回后续路由（沿用现有 handler 的"返回 boolean 表示是否已接管"约定）。
- 校验：`text` 必须是 `string`；缺失或类型不符 → `400 { error }`。
- **不设长度上限**：调试页的风险是粘贴长歌词导致一次分析很慢，而不是安全问题；但**设 200k 字符软上限**并返回 `413`，防止误粘贴超大文件把 worker 卡住。
- `text` 为空白 → `200` 且 `lines: []`（前端不会发起这种请求，但接口要自洽）。

### 2.2 响应

```ts
// shared/types/tokenize.ts
export interface TokenizeApiRequest {
  text: string;
}

export type TokenLang = 'ja' | 'ko' | 'zh' | 'en';

export interface TokenizeLineResult {
  /** 该行在输入中的 0-based 行号（含空行，与输入行序一致） */
  lineIndex: number;
  /** 输入原文（未 trim，供显示） */
  text: string;
  /** 该行分词实际路由到的语种；无 token 时为 null */
  lang: TokenLang | null;
  tokens: TokenDetail[];
}

export interface TokenizeApiResponse {
  lines: TokenizeLineResult[];
  /** 输入总行数（含空行） */
  lineCount: number;
  /** 全部行的 token 总数 */
  tokenCount: number;
  /** 引擎口径（只读展示） */
  engine: { mode: 'normal' };
  /** 服务端本次分析耗时（ms），调试信息 */
  elapsedMs: number;
}
```

`TokenDetail` 增加一个可选字段（`shared/types/tokenization.ts`）：

```ts
export interface TokenDetail {
  surface: string;
  base: string;
  reading?: string;
  pos?: string;
  romaji?: string;
  /** 产生该 token 的引擎语种（路由结果）。历史/兜底数据可能缺省。 */
  lang?: TokenLang;
}
```

**为什么 `lang` 加在 `TokenDetail` 而不是另立类型**：播放面板的 token 与调试页的 token 是同一个领域概念（引擎输出），另立类型会让 `/api/line-tokens` 与 `/api/tokenize` 的契约分叉——正是 ADR-0011 记的那类债务。加可选字段对既有消费方零影响。

**为什么 `TokenLang` 在 shared 里重声明而不是 `import type { LanguageCode } from '@okashi/jp-nlp'`**：`apps/desktop/src/shared/types/*` 现有 8 个文件**无一**引用 `@okashi/*`（只引用彼此）。shared 是 main/preload/renderer 三方共用的**纯类型层**，让它依赖运行包会把这个层次约定打破。代价是该联合类型有 2 份字面量，用一条编译期断言互相锁死（见 `implement.md` 步骤 3）。

### 2.3 `lang` 的来源（口径单一化）

**不重新调用 `detectLanguage`，而是读取 token 自己的 `lang`。** 理由：路由是引擎侧的判断，re-renderer 或 re-handler 一次就是第二份判定（ADR-0017 的教训）。`tokenizeAs` 对一行只用同一个 mapper，因此一行内所有 token 的 `lang` 必然相同：

```
line.lang = line.tokens[0]?.lang ?? null
```

- 有 token → 取第一个 token 的 `lang`（`ja`/`ko`/`zh`/`en` 四选一，由 `map{Japanese,Korean,Chinese}Token` / `tokenizeEnglish` 写入）。
- 无 token → `null`。这不只是"不知道"：`tokenizeLine` 对 `detectLanguage === null`（纯符号/空白）的行**返回空数组**，所以 `null` 恰好等于"该行没有被任何语种引擎接管"，语义准确。
- 若某天出现"有 token 但 `lang` 缺失"（历史兜底 token），取到 `null`，UI 显示「—」，不猜。

## 3. 数据流

```
TokenizerView.vue
  └─ useTokenizer.ts            (状态：text / result / isLoading / error / view)
        └─ POST /api/tokenize   (renderer → http://localhost:3001)
              └─ apiServer.ts   (路由注册，1 行)
                    └─ tokenizeHandlers.ts
                          ├─ 解析 body / 校验 / 切行
                          └─ searchRuntime.handleTokenize(lines)
                                └─ getAnalyzer().analyzeBatch(lines)   ← 单次 worker 往返
                                      └─ packages/jp-nlp（零改动）

词块/词表点击
  └─ useWordDetailPopup.ts      (抽出：弹窗状态 + GET /api/word-detail)
        └─ WordDetailPopup.vue  (复用，零改动)
```

### 3.1 为什么在 handler 里切行、而不是 renderer 切完发多行

切行规则必须唯一。让 renderer 切行等于把"什么算一行"这条口径复制到前端；`tokenizeLine` 内部还会 `trim()`，前端无从得知。所以 body 里只有 `{ text }`，服务端切。

切行规则：`text.replace(/\r\n?/g, '\n').split('\n')`。对每一行都产出一个 `TokenizeLineResult`（含空行，`tokens: []`），保证 `lineIndex` 与输入行号严格对齐——这正是 R4.2「空行占位」的数据基础。

### 3.2 为什么用 `analyzeBatch` 而不是逐行 `analyze`

`WorkerAnalyzer.analyzeBatch(texts)` 在 worker 协议里是一条消息（`{ type: 'analyzeBatch' }`），N 行只需 1 次往返；逐行 `analyze` 会发 N 条消息。`analyzeBatch` 内部就是 `texts.map(tokenizeLine)`，逐行独立路由——语义与需求完全吻合，且引擎侧已有该能力（`packages/jp-nlp/src/lindera-analyzer.ts:312`），无需扩协议。

### 3.3 罗马音在哪算

`romaji = reading ? toRomajiFromKana(reading) : undefined`，在 `handleTokenize` 内完成，与 `/api/line-tokens`（`songLibraryService.ts` 同款调用）口径一致。renderer 只做展示。这是 `packages/AGENTS.md` 与前端规范「不得在 UI 层重实现 NLP 逻辑」的直接要求。

## 4. 分层与文件清单

### 4.1 新增

| 文件 | 职责 |
|---|---|
| `apps/desktop/src/shared/types/tokenize.ts` | `TokenizeApiRequest/Response`、`TokenizeLineResult`、`TokenLang` |
| `apps/desktop/src/main/handlers/tokenizeHandlers.ts` | `handleTokenizeRequest`：路由匹配 + body 解析 + 校验 + 响应 |
| `apps/desktop/src/renderer/utils/tokenDisplay.ts` | 显示用 token 判定（抽出的单一判定） |
| `apps/desktop/src/renderer/composables/useWordDetailPopup.ts` | 词典弹窗状态 + `/api/word-detail` 取数（抽出） |
| `apps/desktop/src/renderer/composables/useTokenizer.ts` | 页面状态 + `POST /api/tokenize` |
| `apps/desktop/src/renderer/components/tokenizer/TokenLineFlow.vue` | 单行的词块流（分かち書き） |
| `apps/desktop/src/renderer/components/tokenizer/TokenTable.vue` | 词表 |
| `apps/desktop/src/renderer/views/TokenizerView.vue` | 页面壳 |

### 4.2 修改

| 文件 | 改动 |
|---|---|
| `shared/types/tokenization.ts` | `TokenDetail` 加 `lang?: TokenLang` |
| `main/services/searchRuntime.ts` | 加 `handleTokenize`（取 analyzer + 逐行映射 + 罗马音） |
| `main/server/apiServer.ts` | 注册 `/api/tokenize`（1 行 + import） |
| `renderer/types/ui.ts` | `ViewId` 加 `'tokenize'` |
| `renderer/composables/useNavigation.ts` | `SIDEBAR_ITEMS` 加一项（Lucide `ScanText`） |
| `renderer/App.vue` | import + `v-else-if` 分支 + `PAGE_TITLES` |
| `renderer/components/TokenizationPanel.vue` | 改用 `tokenDisplay.ts` 的判定 |
| `renderer/composables/useTokenization.ts` | 内部改用 `useWordDetailPopup`，对外返回值不变 |

### 4.3 为什么不抽 `TokenGrid`（对 Q8 方案 A 的收窄，需在验收时确认）

Q8 选定「抽出纯展示子组件，而不是新建第二份词块渲染」。实施时把这条原则落在**两处真实重复**上，而**没有**抽播放面板的卡片网格，理由：

- 播放面板的卡片是 `min-h-[152px]` 的网格卡（读音 / 大字号词形 / 罗马音 / 底部词性徽标），调试页需要的是**一行的内联词块流**与**表格**——两者都不消费"卡片网格"。抽出来也没有第二个调用点。
- 该抽取要动播放界面（`NowPlayingOverlay` 链路），是有回归风险的改动；**零收益 + 有风险**，不该做。

真正会分叉的是另外两处，它们才是 A 的落点：

1. **显示用 token 判定**：`TokenizationPanel.vue:112-133` 内联了 `SKIP_POS_PATTERN` + 空 surface + 纯标点三重判定。调试页需要**同一个**判定（作为「隐藏符号/未知词」开关）。抽到 `utils/tokenDisplay.ts`，两处共用一个 `isDisplayableToken()`。
2. **词典弹窗**：`useTokenization.ts:181-243` 与 `useWordStats.ts:188-243` 已经是两份镜像实现（后者的注释自己写着「与 useTokenization.fetchWordDetail 一致」）。抽到 `useWordDetailPopup.ts`，**本任务只迁移 `useTokenization`**（形态 1:1 对应），`useWordStats` 保持不动并在下方记为遗留债。

### 4.4 登记在案的遗留债（本任务不处理）

- `useWordStats.ts` 仍是 `/api/word-detail` 的第二份实现（差异：seq 化在途作废、只按 `word` 构造参数）。它不属于本任务的改动面，迁移它等于改一个无关页面的取数行为，风险大于收益。**建议另开任务。**

## 5. 关键设计决策与取舍

### D1 走 HTTP 而不是 IPC

取舍：IPC 需要同步改 `main/index.ts` + `preload.ts` + `env.d.ts` 三处，且**在 `pnpm dev:desktop:browser` 模式下不可用**——而浏览器模式恰恰是调试这类工具时最方便的入口。HTTP 方案零桥接改动，两类运行模式都能用。

代价：`http://localhost:3001` 这个 base 在 renderer 里有 20+ 处硬编码，本任务**沿用现约定**，不引入 `API_BASE` 常量（引入它是全仓重构，不属本任务）。

### D2 默认展示引擎直出的全部 token

`隐藏符号/未知词` **默认关闭**。理由：这个页面的用途是"看引擎到底切出了什么"，播放面板的过滤（隐藏 `記号`/`空白`/`unknown`）是**阅读体验**诉求，不是引擎事实。默认开启过滤会让 `ー`、`、`、`unknown` 这类"诊断信号"消失，恰好丢掉调试最需要看的东西。

这是本任务唯一一处**刻意与既有展示口径分叉**的地方，且它带来一个需要写下来的后果：调试页的实词集合应当是播放面板实词集合的**超集**。这一点被写成 AC10 的交叉验证。

### D3 不做 `decompose` / 强制语种 / `pronunciation`

- `decompose` 在 ADR-0008 已定案**未采用**：全库索引跑 `normal`，调试页若能切 `decompose`，展示的口径与建库口径不再同源，调试结论会误导。要开必须连同"建库口径是否也切"一起决策。
- 强制语种需要 `WorkerAnalyzer` 转发 `tokenizeAs`（当前无此方法）+ 扩 `WorkerRequest` 联合类型。首版先用**只读展示路由结果**满足"看得见"，等出现真实误判案例再带着案例决定是否加覆写。
- `pronunciation`/活用形需要改 `mapJapaneseToken` 的字段映射并扩共享类型——跨包 + 契约改动，对"分词是否正确"这个问题帮助有限。

### D4 词性区分只用现有 token，不引入色相

fudoki 的做法是 6 个色相（名詞绿/動詞蓝/形容詞橙/副詞紫/助詞红/感動詞黄）。**不照搬**，因为 `DESIGN.md` 是硬约束：「colors must come from the `--ok-*` token set defined in `App.vue`; do not introduce parallel token names or hard-code hex values outside `App.vue`」，且 `#ED2D7A` 被定为唯一品牌色。加 6 个语义色相等于改设计系统，超出本任务授权。

改为**三级层级**，全部用现有 token：

| 类别 | 判定 | 表现 |
|---|---|---|
| 实词 | pos 首段 ∈ {名詞, 動詞, 形容詞, 形容動詞, 副詞} | `bg-[var(--ok-surface-2)]` + `border-[var(--ok-border)]` + 词形 `text-[var(--ok-text-primary)]` |
| 助词/助动词 | pos 首段 ∈ {助詞, 助動詞} | `bg-transparent` + `border-[var(--ok-border)]` + 词形 `text-[var(--ok-text-secondary)]` |
| 其他（記号/空白/unknown/未归类） | 其余 | `bg-transparent` + `border-dashed border-[var(--ok-border)]` + 词形 `text-[var(--ok-text-muted)]` |

三级足以一眼分出"骨架词 / 语法词 / 非词"，且不新增任何色值。

### D5 词表不做虚拟滚动、不做触底翻页

单次粘贴的文本量由人工决定、上限 200k 字符但实际使用在几百 token 量级。`WordStatsView` 的触底翻页是为"全库几万词"设计的，套过来是过度设计。表格保持朴素实现；若将来出现长文本卡顿，再借鉴 `SongListPanel.vue` 的手写虚拟滚动。

## 6. 兼容性与回归面

| 改动 | 兼容性影响 |
|---|---|
| `TokenDetail` 加可选 `lang` | 纯增字段。`/api/line-tokens` 不返回它（该链路读 DB，没有 lang）→ 读侧必须用 `token.lang ?? null`，不得假设存在 |
| `useTokenization` 内部换实现 | **对外返回的 8 个字段名与语义完全不变**，`App.vue` 与 `TokenizationPanel.vue` 零改动。这是 R8.2 的硬要求，靠"抽取时保持签名"实现，而不是靠调用方适配 |
| `TokenizationPanel` 换用共享判定 | 判定条件逐条等价搬移（空 surface / 纯标点 / POS 黑名单），行为不变 |
| API 新增端点 | 纯新增，无既有消费方 |

### 需要回归的既有链路

1. 播放界面「分词」面板：卡片网格渲染、点卡片弹词典、切歌后弹窗关闭、时间偏移/翻译/罗马音互斥（AGENTS 要求）。
2. 歌词统计页：表格渲染 + 行点击弹词典（**它虽然没改，但共享模块 `tokenDisplay.ts` 的引入可能被误用；确认它没被牵连**）。
3. 搜索口径矩阵（AGENTS）：`可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`。
4. 跨语言：`梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`。
5. 构建：`pnpm --filter @okashi/desktop build`、`pnpm typecheck`。

## 7. 风险与回滚

| 风险 | 触发条件 | 影响 | 处置 |
|---|---|---|---|
| worker 冷启动导致首次分析慢 | 应用刚启动即用 | 首次 ~1-2s | 页面显示 loading；`initializeServices` 已在启动时 `WorkerAnalyzer` 构造，warmup 由首次 `analyze` 触发（引擎单次调用 ~0.013ms，瓶颈在词典加载） |
| 词典缺失 → `tokenizeFallback` | 新环境未跑 `pnpm fetch:dicts` | token 的 `pos` 全为 `unknown` | 这是**正确暴露**：UI 显示 `unknown`，`隐藏符号/未知词` 一开就全空，用户能立刻看出引擎没就绪。页面顶部提示"若全部词性为 unknown，请确认词典资产已就绪" |
| 粘贴超长文本卡住 worker | 误粘贴整本歌词 | 分析按钮长时间 loading | 200k 字符上限返回 `413`；worker 单线程，但 `analyzeBatch` 是同步 native 调用，主进程不阻塞（跑在 worker 线程） |
| 抽 `useWordDetailPopup` 改坏播放面板弹窗 | 抽取时漏掉 `onOpenWordPopup` 回调（暂停播放） | 点击词块不暂停播放 | 抽取时把该回调做成可选的 `onBeforeOpen` 参数，`useTokenization` 显式传入；回归项 1 覆盖 |
| `tokenDisplay.ts` 判定与 `TokenizationPanel` 原逻辑不等价 | 搬移时改写条件顺序 | 播放面板多显/少显某些 token | 逐条等价搬移，不做"顺手优化" |

**回滚**：全部改动集中在 8 个新文件 + 8 个修改点，无 schema/数据迁移。回滚 = `git revert` 该次提交，无残留状态（页面不写库、不写 localStorage，导航持久化里的 `'tokenize'` 会被 `SIDEBAR_ITEMS.some(...)` 校验挡掉，回落 `home`）。

## 8. 交付顺序

见 `implement.md`。总原则：**先让后端契约可验证（curl），再搭页面骨架（可空跑），最后接展示与联动**——每一段都可独立验证，避免"全写完再一起调"。
