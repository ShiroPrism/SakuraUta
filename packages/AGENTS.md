# AGENTS.md (for `packages/`)

本文件用于给后续 AI/Coding Agent 说明：`okashi` 项目在 **P2（索引系统工程化）** 阶段已完成的实现范围、关键约束、调用方式与注意事项。

---

## 1) 目录职责（P2 相关）

- `cli/`
  - CLI 入口与命令编排（`search` / `rebuild` / `index`）
  - 负责从环境变量解析路径与性能参数
- `search/`
  - SQLite FTS 查询服务
  - 多候选词并集查询、结果去重（按 `song_id + time + raw_text`）
- `jp-nlp/`
  - NLP 抽象与 Kuromoji 封装（搜索主链路默认）
  - MeCab 封装保留为兼容实现
  - fallback 分词（无 MeCab 时）
  - 日语动词变形扩展（包含一段/五段及 `する`/`来る` 特例）
- `indexer/`
  - 扫描库文件（LRC + 音频配对）
  - 索引构建/增量更新（SQLite FTS5）
  - 索引状态维护（`song_state`）
- `lyric-parser/`
  - LRC 行解析与统计（含非法行计数）
- `core/`
  - 统一数据模型（`LyricLine`, `TokenIndex`）

---

## 2) P2 已完成能力（基于当前聊天记录）

### 2.1 索引工程化

- 增量索引：`index` 命令按 `mtime` 仅更新变更歌曲。
- 删除同步：源文件删除后会清理对应索引记录。
- 全量重建：`rebuild` 清空并重建全部索引。
- 性能优化：
  - 并发扫描/预处理
  - 分批事务提交阈值
  - SQLite PRAGMA 优化（WAL / NORMAL / MEMORY）
  - FTS optimize

### 2.2 搜索行为

- 查询词通过 Kuromoji 分析后，主链路采用 **`base_form` 精确匹配**（`IN`），不使用 `%term%` 的包含式词根匹配。
- `@okashi/search` 查询条件已收敛为 `lyric_tokens.base_form IN (...)`（不再对 `surface/reading` 并集匹配），降低同音/子串误召回。
- desktop backend 搜索候选词以完整输入优先：先保留 `normalized word` + `hiragana`，并对其做一次“受控 JMDict 精确扩展”，用于恢复汉字/假名对称召回；扩展规则要求“词典行中存在精确词项”后才采纳，避免子串误扩展。
- 若 Kuromoji 将查询稳定解析为单个内容词，则再追加该内容词的 `base_form`。
- 若 Kuromoji 把连续日语词误切成多个动词片段（如 `射しこむ -> 射す + こむ`），desktop backend 会优先走“整词 + 写法扩展”召回，只有整词完全无结果时才回退到 token 级 `base_form` 扩展。
- `@okashi/search` 内的词典（JMDict）仅用于命中词释义（glosses）展示，不再参与召回扩展。
- 处理日英混写（如 `食べるhappy`）可命中 `食べる`。
- 处理原形/变形（如 `重ねる` 与 `重ねて`）结果对齐。
- `@okashi/search` 默认不再固定截断 20 条结果（仅在显式传 `limit` 时限制）。
- desktop backend（`apps/desktop/src/main-dev.ts`）会将搜索结果按歌曲聚合：
  - 同一首歌仅返回一次
  - 歌曲下通过 `hits[]` 返回命中歌词与时间轴

### 2.3 稳定性修复

- 文件匹配已做大小写不敏感与 Unicode 归一化，减少漏收录。
- fallback 规则已避免部分短 n-gram 造成的误召回（例如 `重ねる` 命中无关词）。
- 名词句内搜索增强：fallback 索引包含单汉字 token（如 `心`）。

### 2.4 测试

- `jp-nlp/test/expandJapaneseVerbForms.test.ts` 已存在并覆盖核心词形扩展回归。

### 2.5 当前索引表（已升级）

- `song_lyrics`：行级歌词（`id`, `song_id`, `timestamp`, `original_text`）
- `lyric_tokens`：词素索引（`lyric_id`, `token_index`, `surface`, `reading`, `base_form`, `pos`）
- `song_state`：增量索引状态追踪

---

## 3) 常用命令

在仓库根目录执行：

```bash
pnpm install
pnpm typecheck
pnpm test
```

CLI：

```bash
pnpm dev:cli -- rebuild
pnpm dev:cli -- index
pnpm dev:cli -- search 食べる
```

---

## 4) 环境变量

- `OKASHI_LIBRARY_DIR`：音乐库根目录（如 `F:\Music\jp`）
- `OKASHI_AUDIO_DIR`：音乐文件目录（优先于 `OKASHI_LIBRARY_DIR`）
- `OKASHI_LYRICS_DIR`：歌词文件目录（未设置时默认等于音乐目录）
- `OKASHI_DB_PATH`：SQLite 数据库路径
- `OKASHI_SCAN_CONCURRENCY`：扫描/预处理并发（默认 `4`）
- `OKASHI_COMMIT_EVERY_SONGS`：分批提交阈值（默认 `100`）

说明：`OKASHI_LIBRARY_DIR` 保留用于兼容旧配置，等价于仅设置 `OKASHI_AUDIO_DIR`。

示例（PowerShell）：

```powershell
$env:OKASHI_LIBRARY_DIR = 'F:\Music\jp'
$env:OKASHI_SCAN_CONCURRENCY = '6'
$env:OKASHI_COMMIT_EVERY_SONGS = '60'
```

---

## 5) 约束与协作规则

1. 核心逻辑必须保持 Node 可独立运行（不要把 UI 逻辑耦合进 `packages/*`）。
2. 优先修根因，不做表面补丁。
3. 修改分词/词形/索引策略后，需提醒执行一次 `rebuild`。
4. 大库优先使用 `index` 而不是频繁 `rebuild`。
5. 搜索排序与召回的改动需附带回归测试（至少在 `jp-nlp` 侧补测试）。
6. **SQLite 兼容性**：所有 SQLite 访问统一使用 `better-sqlite3`（而非 `node:sqlite`），以兼容 Electron 内置 Node 20.x 运行时。

补充：涉及搜索精度策略调整时，至少手工回归以下词例：

- `可愛い / かわいい`（结果对称，不写死固定数量基线）
- `痛い`（噪音 `合いたい/言いたい` 命中数应为 0）
- `仕込む`（禁止误命中 `差し込む/射しこむ`）
- `押し寄せる`（应命中 `押し寄せた`）
- `騙す` 与 `だます`（结果集合应基本一致）

---

## 6) 后续建议（P2+）

- 增加搜索相关端到端测试（`cli` 层）覆盖真实词例：
  - `重ねる` / `重ねて`
  - `似合う` / `似合ってる`
  - `食べる` / `食べるhappy`
  - `心` / 句内命中
- 为查询扩展增加可配置阈值（例如最短长度、是否启用某些扩展）。
- 增加索引性能统计输出（扫描/解析/写库耗时分段）。
