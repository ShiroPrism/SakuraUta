# 技术设计：设置页 Lindera 分词词典配置

> 对应 `prd.md`。目标是让「换词典」在**引擎、索引、统计、UI 四条链路**上都自洽，而不是只加一个下载按钮。

## 1. 领域术语（同步写入 `CONTEXT.md`）

| 术语 | 定义 | 易混对象 |
|---|---|---|
| **分词词典**（tokenizer dictionary） | Lindera 形态素分析用的词典资产，落 `data/dicts/lindera-<id>/`，决定 token 怎么切、`base`/`reading`/`pos` 怎么来 | 释义词典 |
| **释义词典**（definition dictionary） | 导入的 Yomitan 词典，落 `dictionaries.sqlite`，决定点词后显示什么释义 | 分词词典 |
| **词典目录**（catalog） | 可下载的分词词典清单（静态数据），不含下载状态 | 磁盘上的 `data/dicts/` |
| **日语分词词典选择** | 当前 ja 链路使用哪套分词词典。**属于曲库身份，不属于界面偏好** | 界面外观等 UI 设置 |
| **兜底词典**（fallback pin） | 未配置/未下载时的 `ipadic` | — |

> 关键区分：**「选择哪套分词词典」是曲库级配置**（换它 = 换分词口径 = 索引全废），与「主题/背景模糊」这类界面偏好不是一类东西。这决定了它必须落 `data/settings.json`（主进程与 CLI 共读），而不是 `localStorage`。

## 2. 模块落位与边界

```
packages/jp-nlp/src/
  dict-catalog.ts      ← 新增：4 套词典的静态清单（纯数据 + 定位规则无关）
  dict-schema.ts       ← 新增：schema-driven 字段定位（唯一一份映射口径）
  dict-install.ts      ← 新增：下载/校验/解压/原子落盘（含 onProgress 回调）
  dict-paths.ts        ← 改：支持「选择」入参，解析出 ja 实际目录
  lindera-analyzer.ts  ← 改：改用 dict-schema 定位；接受 ja 词典目录覆盖
  index.ts             ← 改：导出新增面

packages/core/src/
  lyric-text.ts        ← 改：新增 CONTENT_POS_HEADS / PARTICLE_POS_HEADS（含 形状詞）

packages/search/src/index.ts
                       ← 改：WORD_STATS_POS_CONDITIONS 由 core 的常量生成

packages/indexer/src/index.ts
                       ← 改：LINE_TOKEN_KEY_PREFIX 纳入词典标识并升版

scripts/fetch-lindera-dicts.mjs → .mts
                       ← 改：改为 dict-install 的薄 CLI 包装（消除第二份镜像拷贝）

apps/desktop/src/
  main/services/dictionaryAssets.ts     ← 新增：进度内存态 + 调 dict-install 的薄适配
  main/handlers/tokenizerDictionaryHandlers.ts ← 新增：HTTP 端点
  main/services/workspaceConfig.ts      ← 改：patchSettingsJson + 选择读写
  main/services/searchRuntime.ts        ← 改：按选择构造分析器；tokenize 支持预览词典
  main/services/libraryIndexer.ts       ← 改：重建子进程显式传词典选择
  main/handlers/tokenizeHandlers.ts     ← 改：接受可选 previewDictionary
  renderer/components/TokenizerDictionaryPanel.vue ← 新增
  renderer/components/SettingsPanel.vue  ← 改：新增 section + 原「词典」改名
  renderer/composables/useTokenizerDictionaries.ts ← 新增
  renderer/utils/tokenDisplay.ts        ← 改：词性类别改用 core 常量
  renderer/views/TokenizerView.vue      ← 改：新增预览词典选择 + 预览态标注
```

**边界原则**（`AGENTS.md`）：
- 下载/校验/解压/映射逻辑**只在 `packages/jp-nlp`**，主进程只做「进度内存态 + 路由」的薄适配；renderer 不碰任何 fs/网络。
- `packages/*` 保持 Node 纯净，不依赖 Electron。
- 词性口径常量与消费方**同源**：常量在 `@okashi/core`，被 `search`（后端）与 renderer（前端）共同消费。

## 3. 词典目录（catalog）

| id | 展示名 | 资产名 | 目标目录 | 体积(v5.0.1) | schema 与 ipadic 关系 | 最低绑定 |
|---|---|---|---|---|---|---|
| `ipadic` | IPADIC | `lindera-ipadic-<v>.zip` | `lindera-ipadic` | 15.1MB | 基准 | 5.0.0 |
| `ipadic-neologd` | IPADIC NEologd | `lindera-ipadic-neologd-<v>.zip` | `lindera-ipadic-neologd` | 291MB | **逐字段相同** | 5.0.0 |
| `unidic` | UniDic | `lindera-unidic-<v>.zip` | `lindera-unidic` | 51.9MB | 字段位不同（21 字段） | 5.0.0 |
| `sudachidict` | SudachiDict | `lindera-sudachidict-<v>.zip` | `lindera-sudachidict` | — | 字段位不同（19 字段，含 `display_surface` 前置） | **6.0.0** |

- `cc-cedict` / `ko-dic` **不进 catalog 的 UI**，但继续由 `LANG_DICT_DIR_NAME` 服务 zh/ko 路由（不动）。
- 下载版本 `v = lindera.version()`（实测返回 `'5.0.1'`），**不写死、不让用户选**。
- URL：`https://github.com/lindera/lindera/releases/download/v${v}/${assetName}`。
- 可用性 = `compareSemver(bindingVersion, minBindingVersion) >= 0`，**运行时计算** → 绑定升级后 `sudachidict` 自动变为可用，无需改代码。

## 4. schema-driven 字段定位（本设计的核心）

### 4.1 为什么必须做

`ADR-0008` 原文要求「字段映射经 `metadata().schema` 定位，**禁止硬编码**」，但 `lindera-analyzer.ts:60-62` 是硬编码：

```ts
const IPADIC_FIELD = { posStart: 0, posEnd: 3, baseForm: 6, reading: 7 };
```

### 4.2 schema 从哪里取

**重要约束**：`lindera-nodejs@5.0.1` 的 `Metadata` 对象**不暴露 schema**——实测其原型只有 9 个标量 getter（`name`/`encoding`/…）与 `toObject()`，两者都不含 schema；`m.schema()` 不存在。

因此 schema 的**唯一可靠来源是词典目录内的 `metadata.json`**：

```
<dictPath>/metadata.json → dictionary_schema.fields: string[]
```

实测 `ipadic` 与 `unidic` 均存在该键，`user_dictionary_schema.fields` 均为 `["surface","part_of_speech","reading"]`（与既有用户词典三列实现一致 → 用户词典在四套词典下都可用）。

### 4.3 定位规则

`details` 是 `fields` **去掉前 4 个结构字段**（`surface` / `left_context_id` / `right_context_id` / `cost`）后的投影，故：

```
details[i] === fields[i + 4]
```

该结论有官方依据：`Schema.get_custom_fields()` 的文档定义为 “Fields beyond index 3”。

映射产出：

```ts
interface DictFieldMapping {
  posIndexes: number[];   // part_of_speech + subcategory_1..3 中实际存在的
  baseIndex?: number;     // base_form | orthographic_base_form | normalized_form
  readingIndex?: number;  // reading
  baseFieldName?: string; // 供调试/日志
}
```

各词典实测定位结果：

| 词典 | posIndexes | base | reading |
|---|---|---|---|
| ipadic | [0,1,2,3] | 6 (`base_form`) | 7 |
| ipadic-neologd | [0,1,2,3] | 6 (`base_form`) | 7 |
| unidic | [0,1,2,3] | **10** (`orthographic_base_form`) | **6** |
| sudachidict | [1,2,3,4] | 8 (`normalized_form`) | 7 |
| *(现有硬编码)* | [0,1,2,3] | 6 | 7 |

**ipadic 与 neologd 的定位结果与现有硬编码完全一致 → 对既有行为零变化**（这是本重构可以安全落地的关键前提，已实测确认）。

### 4.4 失败处理

`metadata.json` 缺失/不可解析/`fields` 缺失 → **抛错并 warnOnce**，该语言降级到 `tokenizeFallback`（与「词典缺失」同一条既有降级路径），**不静默回退硬编码**。理由：静默回退会产出错位数据污染全库，比直接降级更糟。

### 4.5 词典形选择的排除项

不用 UniDic 的 `lexeme`：实测 `バッグ` 的 `lexeme` 为 `バッグ-bag`（含词源后缀），会污染统计与搜索。用 `orthographic_base_form`（`バッグ`）正确。
`sudachidict` 无 `base_form`/`orthographic_base_form`，退到 `normalized_form`；`dictionary_form_id` 是 ID 不是词形，不可用。**该退化在绑定升级到 6.x 后需实测复核**（本文档标注为已知待验证项）。

## 5. 词性体系兼容

### 5.1 问题

| | IPADIC | UniDic / SudachiDict |
|---|---|---|
| な-形容词 | `名詞-形容動詞語幹`（head=`名詞` ✅） | `形状詞-*`（head=`形状詞` ❌） |
| 标点 | `記号-*`（且 ASCII 符号被兜底成 `名詞-サ変接続`） | `補助記号-*` ✅ |
| 名词细分 | `名詞-一般` | `名詞-普通名詞-一般`（head 相同 ✅） |

实测 `綺麗`/`静か`/`大切` 在 UniDic 下 head 全为 `形状詞`，落在现有 `content` 集合之外 → **词频统计默认口径静默漏掉所有 な-形容词**，前端也会把它们降级显示为「其他」。

### 5.2 方案：口径常量单一来源，**引擎输出保持原始**

- `@okashi/core/src/lyric-text.ts` 新增（与既有 `SYMBOL_POS_PREFIXES` 并列）：

```ts
export const CONTENT_POS_HEADS = ['名詞','動詞','形容詞','形容動詞','形状詞','副詞'] as const;
export const PARTICLE_POS_HEADS = ['助詞','助動詞'] as const;
export function posHead(pos?: string | null): string;  // 取 `-` 前首段
```

- `packages/search`：`WORD_STATS_POS_CONDITIONS` **由常量生成** SQL，不再写字面量：

```ts
content: `(${CONTENT_POS_HEADS.map(h => `lt.pos LIKE '${h}%'`).join(' OR ')})`
```

- renderer `tokenDisplay.ts` 的 `classifyPos` 改为消费同一常量（`posHead` 也直接复用 core 的实现，消除第二份）。
  - 需给 `apps/desktop` 增加 `@okashi/core` 依赖（core 自身零依赖、纯 Node 领域包，无 Electron 耦合）。

**为什么不把 `形状詞` 归一化成 `形容動詞` 写进引擎**：`ADR-0019` 承诺「分词调试页直出引擎原始输出」。若在引擎映射层改写词性，该承诺被破坏。保持引擎输出原始 + 把「哪些词性算实词」提升为共享口径，既修好统计，又不牺牲引擎可见性。

**为什么不只改一处**：只改前端 → 后端统计仍漏；只改后端 → 前端仍降级显示。两处必须同源，故常量上提到 core（沿用 ADR-0017 已确立的模式）。

## 6. 词典选择的持久化与跨进程一致

### 6.1 存储

`data/settings.json` 新增：

```jsonc
{ "tokenizerDictionary": { "ja": "ipadic" } }
```

为将来语种扩展留 `ja` 这一层，但**当前只允许 `ja`**（zh/ko 不开放）。

`workspaceConfig.ts` 的 `saveSettingsJson(root, audioDirs, lyricsDirs)` 位置参数式签名已不够用，改为：

```ts
export async function patchSettingsJson(root: string, patch: Partial<SettingsJson>): Promise<void>;
// 内部仍是 load → merge → write（保持既有「读-合并-写」语义，避免抹掉其它键）
export async function saveSettingsJson(...)  // 保留为 patchSettingsJson 的薄包装，调用方零改动
```

### 6.2 读取优先级（三处共用同一函数）

```
OKASHI_TOKENIZER_DICT_JA 环境变量  >  data/settings.json 的 tokenizerDictionary.ja  >  'ipadic'
```

- 桌面主进程：启动时与选择变更时读，用于构造分析器。
- CLI 重建子进程：`libraryIndexer.runRebuildWithPaths` 在 spawn 的 `env` 里**显式注入** `OKASHI_TOKENIZER_DICT_JA`（该函数已有注入 `OKASHI_AUDIO_DIR`/`OKASHI_LYRICS_DIR` 的先例）。
- CLI 单独手动调用且未设环境变量时，回退读 `data/settings.json`；都读不到才用 `ipadic`。

> 这是本设计里**最容易出错的一环**：`packages/cli` 不读 `data/settings.json` 是既有已知陷阱。若只在 UI 侧切换而不传环境变量，会出现「查询侧用 UniDic / 索引侧用 IPADIC」的静默错配。因此**环境变量注入是硬要求**，并有 AC8 专门验证。

### 6.3 目录解析

`dict-paths.ts` 扩展：

```ts
export function resolveDictPaths(startDir?: string, options?: { jaKind?: string }): DictPaths;
// jaKind 缺省 → 按 §6.2 优先级解析
// DictPaths 增 jaDict: string（ja 实际目录），ipadic 字段保留（向后兼容）
```

`LANG_DICT_DIR_NAME` 保持服务 ko/zh；ja 改由 `jaKind` 决定目录名 `lindera-<jaKind>`。

## 7. 换词典 = 曲库级变更（失效链路）

```
用户选用 UniDic
   ↓ POST /api/settings/tokenizer-dictionary { id: 'unidic' }
写入 settings.json
   ↓
UI 提示「需重建索引」→ 用户点「保存并重建」（视图唯一品牌 CTA，复用既有入口）
   ↓ POST /api/settings/library
spawn CLI rebuild，env 注入 OKASHI_TOKENIZER_DICT_JA=unidic
   ↓ 子进程用 UniDic 分词，写 lyric_tokens
重建完成 → emitLibraryUpdated('rebuild') → 曲库版本 +1
   ↓ renderer 收到 library-index-updated，派生缓存（ADR-0018）作废重取
```

### 7.1 `line_token_cache` 前缀（**必须改**）

`rebuild` **不清** `line_token_cache`（实测只清 `lyric_tokens`/`song_lyrics`/`song_state`）。若前缀不含词典标识，换成 UniDic 后重建仍会命中 IPADIC 时期缓存的行 token → 索引里混着两套口径。

改法（`packages/indexer/src/index.ts:28-32`）：

```ts
// v7 → v8（schema-driven 映射口径变化）
// 并纳入 ja 词典标识：不同词典对同一行文本的切分不同，缓存不可跨词典复用
const LINE_TOKEN_KEY_PREFIX = 'lindera-v8:';
function lineTokenKey(text, route) {
  return `${LINE_TOKEN_KEY_PREFIX}${resolveJaDictKind()}:${route ?? 'x'}:${text.trim().normalize('NFC')}`;
}
```

旧 `lindera-v7:*` 行自然失效（前缀不同），无需迁移；表内陈旧行不做清理（与既有行为一致）。

### 7.2 是否需要额外 bump 曲库版本

不需要。换词典后的重建本身就会 `emitLibraryUpdated('rebuild')`，ADR-0018 的失效链路自然覆盖。**唯一要求**是不引入「换了词典但不重建」的可达状态——UI 上用「需重建」提示 + 未重建期间显示警示来兜住（同 R8 的预览标注思路）。

## 8. 下载实现

### 8.1 单份实现，两个消费者

`packages/jp-nlp/src/dict-install.ts`：

```ts
export interface InstallProgress {
  phase: 'checking' | 'downloading' | 'verifying' | 'extracting' | 'done';
  receivedBytes: number;
  totalBytes: number;   // 来自 Content-Length；未知时 0
  percent: number;      // totalBytes 已知时 0-100，否则 -1
}
export interface InstallOptions {
  id: string; version: string; dictDir: string; cacheDir: string;
  onProgress?: (p: InstallProgress) => void;
}
export async function installDictionary(opts: InstallOptions): Promise<InstallResult>;
export async function inspectDictionary(opts): Promise<DictInstallState>; // installed? pinned? version?
```

两个消费者：
1. 桌面主进程（`dictionaryAssets.ts` 薄适配 + 进度内存态）
2. `scripts/fetch-lindera-dicts.mts`（薄 CLI 包装）

**为什么 `fetch:dicts` 改成 `.mts` + `tsx`**：新环境引导顺序是 `pnpm install` → `pnpm fetch:dicts` → 构建，即 `fetch:dicts` **必须在无构建产物时可用**。根 `devDependencies` 已有 `tsx`（测试在用），故 `"fetch:dicts": "tsx scripts/fetch-lindera-dicts.mts"` 可直接 import `packages/jp-nlp/src/*` 的 TS 源码——**无构建、无镜像拷贝**。若改成 import `dist`，则会破坏引导顺序。

### 8.2 下载与落盘流程

```
inspect → 已 pin 命中且目录完整？→ 幂等返回（不下载）
   ↓ 否
磁盘空间校验（需要 zipSize × 2.2，解压 + 缓存同时存在）
   ↓
检查 cacheDir/<zip> 是否已存在且 hash 匹配 → 命中则跳过下载
   ↓
流式下载 → cacheDir/<zip>.part，边下边算 sha256、边报进度
   ↓ Content-Length 已知时给百分比
解压到 dictDir/.stage-<id>/（Windows: Expand-Archive；Unix: unzip → tar）
   ↓ 单层包裹目录 → 上提
sha256 校验（pin 命中才接受；未 pin 则输出哈希供人工 pin）
   ↓
rm -rf 旧目标目录 → rename 原子落盘 → 写 .okashi-dict-pin
```

失败路径：删除 `.part` 与 `.stage-*`，保留旧目录不动（**不得让失败的下载破坏一个正在使用的词典**）。

### 8.3 进度通道

复用**既有唯一范式**：主进程内存态 `downloadProgress`（形状对齐 `RebuildProgressState`）+ renderer 750ms 轮询 HTTP。不引入 SSE/WebSocket/IPC 事件流——避免出现第二种进度机制。

## 9. HTTP 端点

| 方法 | 路径 | 作用 |
|---|---|---|
| `GET` | `/api/tokenizer-dictionaries` | 返回 `{ bindingVersion, selected, available[], items[] }`，每项含 `id/label/sizeBytes/sha256Pinned/available/minBindingVersion/installed/installedVersion/status/progress` |
| `POST` | `/api/tokenizer-dictionaries/download` | `{ id }` → 启动下载，**立即返回**；进度由上面的 GET 轮询 |
| `POST` | `/api/tokenizer-dictionaries/select` | `{ id }` → 持久化选择；返回 `{ selected, rebuildRequired: true }` |
| `POST` | `/api/tokenize` | **扩展**：可选 `previewDictionary?: string`，用于调试页试跑 |

放在新 handler（`tokenizerDictionaryHandlers.ts`），不改 `settingsHandlers` 的职责。

## 10. 分词调试页预览

- 新端点参数 `previewDictionary` 走 `handleTokenize(text, previewDictionary?)`。
- 实现：用候选词典目录**构造一次性 `LinderaAnalyzer`（进程内、非 worker）**，用完即弃。与生产链路**共用同一套 mapper 与 schema 定位**（R8.4）。
- **零副作用**：不写 `song_lyrics`/`lyric_tokens`/`song_state`、不改 settings、不 `emitLibraryUpdated`、不写 `line_token_cache`（`handleTokenize` 本来就不碰库，扩展后同样不碰）。
- 预览态标注：`engine` 字段回传 `{ mode, previewDictionary }`，前端据此显示「预览：UniDic，索引未重建」的醒目提示 + 视觉区隔。
- **与 ADR-0019 的关系**：ADR-0019 拒绝 `mode` 切换与强制语种覆写，理由是「能切就会与建库口径不同源而误导」。词典预览**保留**但被三条护栏约束：① 只在调试页（零副作用观察窗口）；② 必须显式标注「索引未重建」；③ 不改任何持久化状态。理由：换词典要付全库重建代价（neologd 291MB + 全量分词），在付代价前提供评估手段收益明确；而 `mode`/语种覆写没有这个「先评估再重来」的性质。

## 11. 关键决策与取舍

| 决策 | 取舍 | 理由 |
|---|---|---|
| schema 从 `metadata.json` 读，不用绑定 API | 需要自己读文件 | 绑定 `Metadata` 不暴露 schema（实测），无其它途径 |
| 引擎输出保持原始词性，口径上提 core | 需给 desktop 加 `@okashi/core` 依赖 | 保住 ADR-0019 的「直出原始输出」承诺；避免第二份口径 |
| 选择落 settings.json 而非 localStorage | 需改 `workspaceConfig` 读写 | CLI 重建子进程必须共读，localStorage 不可达 |
| `fetch:dicts` 改 `.mts` + tsx | 改脚本扩展名与根 script | 保持「无构建可用」的引导顺序，同时消除镜像拷贝 |
| 词典预览保留（带护栏） | 与 ADR-0019 的保守立场有张力 | 「先评估再付重建代价」是 `mode` 切换所不具备的性质 |
| `sudachidict` 声明但运行时禁用 | 用户要求的四套里有一套不可用 | 上游阻塞（无 5.x 资产 + 无 npm 6.x 绑定）；声明式处置可在绑定升级后自动可用 |
| 不升级绑定 | 不能启用 sudachidict；neologd 291MB | 升级会改变全库分词口径，需独立回归，混在一起会让问题归因不清 |

## 12. 兼容性 / 回滚

- **兼容**：旧 `data/settings.json`（无 `tokenizerDictionary` 字段）→ 读为 `ipadic`，行为与改动前完全一致。
- **兼容**：未下载任何新词典的用户 → 只看到「未下载」状态，功能不受影响。
- **回滚**：选用回 `ipadic` + 重建即可回到原口径（`line_token_cache` 前缀含词典标识，v7 缓存仍在，但 v8 前缀会重新分词；如需复用需手工改前缀，属运维细节）。
- **不可逆点**：无。下载的词典可直接删目录；选择可随时切回。

## 13. 已知待验证项（实现期确认）

1. `sudachidict` 的 `normalized_form` 作为 `base` 是否合适 —— 绑定 ≥6.0.0 后实测复核。
2. `ipadic-neologd`（291MB）在 `data/dicts/` 的加载耗时与内存占用 —— 实现期实测，必要时在 UI 上说明。
3. UniDic 下**分词粒度变化**对既有回归集的影响（实测 `関西国際空港` IPADIC=1 token / UniDic=3 token）——预期变化正确，但需在 ADR 中记录为「换词典即换口径」的预期后果。
