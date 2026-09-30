# 执行计划：设置页 Lindera 分词词典配置

> 对应 `prd.md` / `design.md`。
> 顺序原则：**先让引擎在多词典下正确，再让它可被配置，最后才加 UI**。每阶段末尾都必须可独立验证。

## 阶段总览

| 阶段 | 内容 | 可独立验证 | 回滚点 |
|---|---|---|---|
| A | 引擎侧：catalog + schema 定位 + 词性口径 | ✅ 单测 + 探针 | A 结束前不碰 UI |
| B | 选择持久化 + 跨进程通道 | ✅ 单测 + CLI 冒烟 | 旧 settings 无新字段仍走 ipadic |
| C | 下载器 + 脚本改造 | ✅ CLI 下载 unidic | 旧脚本可从 git 取回 |
| D | 主进程端点 + 进度 | ✅ curl HTTP | 无 UI 时不影响既有功能 |
| E | 设置页 UI | ✅ 实机 | UI 可整体撤掉，引擎仍可用 |
| F | 调试页预览 | ✅ 实机 | 预览是纯增量 |
| G | 文档 + 实机全流程 + 提交 | ✅ 全 AC | — |

---

## 阶段 A：引擎侧（最高风险，先做）

### A1 词性口径上提 `@okashi/core`

- [ ] `packages/core/src/lyric-text.ts` 新增 `CONTENT_POS_HEADS`（含 `形状詞`）、`PARTICLE_POS_HEADS`、`posHead()`
- [ ] `packages/core/src/index.ts` 导出新增面
- [ ] 补测：`packages/core/tests/lyric-text.test.ts` 增 `形状詞-一般` 归为 content、`補助記号-句点` 归为符号
- [ ] `packages/search/src/index.ts` 的 `WORD_STATS_POS_CONDITIONS` 改为由常量生成
- [ ] `apps/desktop/package.json` 增加 `@okashi/core` 依赖（`workspace:*`）
- [ ] `renderer/utils/tokenDisplay.ts` 的 `classifyPos` 与 `posHead` 改用 core 实现

**验证**
```bash
pnpm --filter @okashi/core build && pnpm --filter @okashi/search build
pnpm --filter @okashi/core test
node node_modules/typescript/bin/tsc -p packages/search/tsconfig.build.json
```
**回归要点**：`content` 口径对 ipadic 结果**不得变化**（ipadic 不产出 `形状詞`）。

### A2 schema-driven 字段定位

- [ ] 新增 `packages/jp-nlp/src/dict-schema.ts`：从 `<dictPath>/metadata.json` 读 `dictionary_schema.fields`，产出 `DictFieldMapping`（`posIndexes` / `baseIndex` / `readingIndex` / `baseFieldName`）
  - `DETAIL_OFFSET = 4`，附注释说明依据（`Schema.get_custom_fields()` = “Fields beyond index 3”）
  - `base` 优先级 `base_form` → `orthographic_base_form` → `normalized_form`
  - 失败抛错（不静默回退）
- [ ] `lindera-analyzer.ts` 删除 `IPADIC_FIELD`，`ja` 映射改用 mapping；`KO_DIC_FIELD`/`CC_CEDICT_FIELD` 本次**保持硬编码**（不动 zh/ko，缩小爆炸半径）
- [ ] 单测：`packages/jp-nlp/tests/dict-schema.test.ts`
  - ipadic mapping 必须等于 `{posIndexes:[0,1,2,3], baseIndex:6, readingIndex:7}`
  - unidic mapping 必须等于 `{posIndexes:[0,1,2,3], baseIndex:10, readingIndex:6}`
  - `metadata.json` 缺失时抛错

**验证（关键）**
```bash
pnpm --filter @okashi/jp-nlp build && pnpm --filter @okashi/jp-nlp test
node outputs/probe-unidic.mjs   # 探针：ipadic 逐字段一致
```
**回归要点**：`packages/jp-nlp/tests/lindera.test.ts` 全绿；回归词逐字段一致（AC10）。

### A3 ja 词典目录可覆盖

- [ ] `dict-paths.ts`：`resolveDictPaths(startDir?, { jaKind? })`；`DictPaths` 增 `jaDict`，保留 `ipadic` 字段（向后兼容）
- [ ] `lindera-analyzer.ts`：ja 用 `this.dictDir/LANG_DICT_DIR_NAME.ja` 改为可被 `jaKind` 覆盖
- [ ] `LANG_DICT_DIR_NAME` 保持服务 ko/zh

**验证**：`pnpm --filter @okashi/jp-nlp test`；探针分别指向 ipadic 与 unidic 目录各跑一次。

**回滚点 A**：A 结束前不触碰 UI/下载。若 A2 的 ipadic 一致性回归失败，整体回退到本文档修订版。

---

## 阶段 B：选择持久化与跨进程通道

- [ ] `packages/jp-nlp` 新增 `resolveJaDictKind(explicit?)`：显式入参 > `OKASHI_TOKENIZER_DICT_JA` > `data/settings.json`.`tokenizerDictionary.ja` > `'ipadic'`
- [ ] `workspaceConfig.ts`：`SettingsJson` 增 `tokenizerDictionary?: { ja?: string }`；新增 `patchSettingsJson(root, patch)`，`saveSettingsJson` 改为其薄包装（**保持既有「读-合并-写」语义**）
- [ ] 新增 `readTokenizerDictionarySetting(root)` / `writeTokenizerDictionarySetting(root, id)`
- [ ] `searchRuntime.ts`：`initializeServices` 按选择构造分析器（`dictDir` + `jaKind`）
- [ ] `libraryIndexer.runRebuildWithPaths`：spawn 的 `env` 增 `OKASHI_TOKENIZER_DICT_JA`
- [ ] `packages/cli/src/cli.ts`：`resolveDictPaths()` 调用点传入选择；`--help` 增该环境变量说明

**验证**
```bash
pnpm --filter @okashi/jp-nlp test
pnpm --filter @okashi/cli build
# 冒烟：显式注入环境变量后 CLI 走指定词典
OKASHI_TOKENIZER_DICT_JA=ipadic pnpm dev:cli -- search 食べる
```
**回归要点**：无该环境变量、旧 `settings.json` 时**行为与改动前一致**（走 ipadic）。

**回滚点 B**：B 是纯管道，回滚只需还原 `workspaceConfig`/`searchRuntime`/`libraryIndexer` 三处。

---

## 阶段 C：下载器

- [ ] 新增 `packages/jp-nlp/src/dict-catalog.ts`（4 套词典静态清单 + 版本/URL 推导 + 可用性计算）
- [ ] 新增 `packages/jp-nlp/src/dict-install.ts`
  - `inspectDictionary()`：目录是否完整、`.okashi-dict-pin` 是否命中
  - `installDictionary()`：磁盘校验 → 缓存复用 → 流式下载（`receivedBytes`/`totalBytes`/`percent`）→ sha256 → 解压到 `.stage-<id>` → 原子改名 → 写 pin
  - 失败清理 `.part`/`.stage-*`，**不动既有可用目录**
- [ ] `index.ts` 导出新增面
- [ ] `scripts/fetch-lindera-dicts.mjs` → `scripts/fetch-lindera-dicts.mts`，改为薄包装；根 `package.json` 的 `fetch:dicts` 改 `tsx scripts/fetch-lindera-dicts.mts`；`prettier` 脚本 glob 补 `scripts/**/*.mts`
- [ ] 采集并 pin 新词典的 sha256（`ipadic-neologd` / `unidic` / `sudachidict`）
- [ ] 单测：`packages/jp-nlp/tests/dict-install.test.ts`（用本地 zip fixture 覆盖：pin 命中幂等、hash 不匹配拒绝、失败清理）

**验证（必须先做）**
```bash
# 确认无构建前提下仍可用（引导顺序不被破坏）
git stash -u 2>/dev/null; pnpm fetch:dicts --help || true
pnpm fetch:dicts unidic      # 幂等：命中已有缓存应跳过下载
```
**注意**：`data/dicts-cache/lindera-unidic-5.0.1.zip` 本地已有（本轮探针下载），可用于验证缓存复用路径。

**回滚点 C**：`.mts` 可直接改回 `.mjs` + 恢复根 script（旧内容在 git 历史）。

---

## 阶段 D：主进程端点与进度

- [ ] `main/services/dictionaryAssets.ts`：进度内存态（形状对齐 `RebuildProgressState`）+ 薄适配 `dict-install`
- [ ] `main/handlers/tokenizerDictionaryHandlers.ts`：3 个 handler
- [ ] `main/server/apiServer.ts`：注册 3 条路由
- [ ] 并发保护：下载中再次 POST 返回 409/既有任务信息

**验证**
```bash
curl -s http://127.0.0.1:3001/api/tokenizer-dictionaries | node -e "..."   # 看 bindingVersion/available/installed
curl -s -X POST http://127.0.0.1:3001/api/tokenizer-dictionaries/select -d '{"id":"ipadic"}' -H 'Content-Type: application/json'
cat data/settings.json    # 确认字段写入且 audioDirs/lyricsDirs 未被抹掉
```
**回归要点**：`data/settings.json` 保存曲库路径时不得抹掉 `tokenizerDictionary`（读-合并-写）。

---

## 阶段 E：设置页 UI

- [ ] 新增 `components/TokenizerDictionaryPanel.vue`（列表 + 状态 + 次级动作）
- [ ] 新增 `composables/useTokenizerDictionaries.ts`（GET/轮询/下载/选用）
- [ ] `SettingsPanel.vue`：新增「分词词典」section；原「词典」`h3` 改「释义词典」并改说明文案
- [ ] 遵守 `DESIGN.md`：section 卡片 10px 圆角 + `surface-1`；`h3` 14/600；行标签 13/400；说明 12/400 muted；禁用 `--ok-text-disabled`；动作全部次级/ghost（**不加品牌 CTA**）；Lucide 图标

**验证（实机）**
```bash
pnpm --filter @okashi/desktop build   # 有效门禁：会真正编译 .vue
```
再用 playwright-electron MCP 接管（`127.0.0.1:9222`）走查：进设置页 → 4 行状态正确 → 下载 → 选用 → 提示需重建。
**注意**：主进程改动**不热更新**，须重启应用；`localStorage['okashi:desktop-nav'] = {"currentView":"settings"}` + reload 比点侧栏可靠。

---

## 阶段 F：分词调试页预览

- [ ] `tokenizeHandlers.ts` + `searchRuntime.handleTokenize(text, previewDictionary?)`
- [ ] 预览用一次性**进程内** `LinderaAnalyzer`（非 worker），与生产共用 mapper/schema 定位
- [ ] 响应 `engine` 增 `previewDictionary`；`shared/types/tokenize.ts` 同步
- [ ] `TokenizerView.vue`：词典选择器（仅列出已下载且可用项）+ 预览态标注 + 视觉区隔

**验证（实机 + 副作用核查）**
```bash
# 预览前后对比行数与曲库版本
node -e "const db=require('better-sqlite3')('data/okashi.sqlite');for(const t of ['song_lyrics','lyric_tokens','line_token_cache'])console.log(t,db.prepare('SELECT COUNT(*) c FROM '+t).get().c)"
curl -s http://127.0.0.1:3001/api/library-revision
```
**回归要点**：预览后三项计数不变、曲库版本不前进（AC17）。

---

## 阶段 G：文档与收尾

- [ ] `docs/adr/0020-tokenizer-dictionary-selection.md`（新建，见下方门槛判断）
- [ ] 更新 `docs/adr/0008-...md`：补记「字段映射已按 schema-driven 落地」并修正原文与之不符之处
- [ ] `CONTEXT.md` 补 4 个术语（分词词典 / 释义词典 / 词典目录 / 日语分词词典选择）
- [ ] `change-log/0.20.0.md`
- [ ] `AGENTS.md` 回归矩阵补「换词典」项
- [ ] 版本号 `0.19.0` → `0.20.0`
- [ ] `.workbuddy/memory/` 追加日志；`MEMORY.md` 补长期事实
- [ ] 清理本轮探针产物（`outputs/probe-unidic.mjs`、`data/dicts-probe/`）

**ADR 门槛判断（domain-modeling 三条）** —— 拟建 `ADR-0020`：
1. **难以逆转** ✅ 换词典使全库派生数据作废；`line_token_cache` 前缀语义变更
2. **无上下文会困惑** ✅ 未来读者会问「为什么设置页里换词典要重建而换主题不用」「为什么 sudachidict 是灰的」
3. **真实取舍** ✅ schema 从磁盘读 vs 绑定 API；引擎输出原始词性 vs 归一化；预览保留 vs ADR-0019 的保守立场；`fetch:dicts` 改 tsx

**验证（全量）**
```bash
pnpm typecheck
pnpm test
pnpm --filter @okashi/desktop build
pnpm dev:cli -- search 食べる          # CLI 冒烟
```
```
回归矩阵：可愛い / かわいい、痛い、押し寄せる、仕込む、騙す / だます
跨语言：梦 → 夢、铁 / 鐵 → 鉄、愛 / 風
标点不入榜：( ) ♪ ー 々
署名行不入库：词：/ 曲：/ 编曲：
```

**提交顺序（Trellis 硬约束）**：先提交工作改动 → `task.py archive` → `add_session`。

---

## 风险与对策

| 风险 | 对策 |
|---|---|
| schema-driven 重构意外改变 ipadic 行为 | A2 单测断言 ipadic mapping 恒等于旧常量；实机逐字段回归回归词 |
| CLI 子进程与主进程词典错配 | 环境变量**显式注入**（不靠推断）；AC8 专门验证，不靠「没报错」推断 |
| 换词典后命中旧 `line_token_cache` | 前缀纳入词典标识 + 升 v8；AC17 核查缓存行数 |
| 291MB 下载被网络中断 | 展示进度与体积；失败清理半成品且不动旧目录；可重试（不做续传） |
| `fetch:dicts` 破坏无构建引导顺序 | 改 `.mts` + tsx，import TS 源码而非 dist；提交前实测 |
| 主进程改动不热更新导致误判 | 阶段 D/E/F 验证前**重启应用**，不凭「没报错」推断主进程已生效 |
| 范围蔓延到 zh/ko 词典 | `KO_DIC_FIELD`/`CC_CEDICT_FIELD` 保持硬编码，`LANG_DICT_DIR_NAME` 不动 |
