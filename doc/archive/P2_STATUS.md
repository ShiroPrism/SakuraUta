# okashi 项目阶段总结（截至 P2）

> 本文档基于当前对话中的实施与验证记录，汇总 **P0~P2** 已完成内容、功能实现细节与使用方法。

## 1. 阶段完成情况

### P0 — 架构准备（已完成）

- 已建立 monorepo 结构（`apps/`、`packages/`、`data/`、`scripts/`）。
- 核心模块已独立：`core / jp-nlp / lyric-parser / indexer / search / cli`。
- 核心数据模型已落地（`LyricLine`、`TokenIndex`）。
- 核心逻辑可脱离 UI 运行（CLI 可独立执行）。

### P1 — CLI 原型（已完成）

- 已打通完整链路：
  - 文件扫描（递归扫描、LRC+音频同名配对）
  - LRC 解析（时间戳解析）
  - 日语分析接口（MeCab 可用时优先，异常时自动 fallback）
  - SQLite FTS5 索引构建
  - CLI 查询（输入词 -> 分析/扩展 -> FTS 匹配 -> `song @ time` 输出）

### P2 — 索引系统工程化（已完成）

- 增量索引：
  - 新增 `index` 命令，按文件修改时间（mtime）增量更新。
  - 支持删除检测：源文件消失时索引同步移除。
- 重建索引：
  - `rebuild` 保留全量重建能力。
- 错误处理：
  - MeCab 异常自动回退 fallback 分词。
  - LRC 非法行统计并警告，不中断全流程。
- 性能优化：
  - 批量预处理（含批量 NLP）
  - 并发扫描/准备
  - 分批事务提交阈值
  - SQLite PRAGMA 优化（WAL / NORMAL / MEMORY）
  - FTS optimize

---

## 2. 功能实现要点（当前版本）

### 2.1 搜索与词形扩展

- 已支持查询词多候选扩展（基础词+分析词+变形规则扩展）。
- 已补充日语动词规则（含一段/五段、て形/た形、部分被动/使役/可能扩展）。
- 已修复混写场景：如 `食べるhappy` 句子可通过 `食べる` 命中。
- 已增强名词命中：fallback 索引包含单汉字 token（如 `心`）。

### 2.2 索引稳健性

- 扫描匹配加入大小写不敏感 + Unicode 归一化，降低文件名边界漏配对概率。
- 支持大库场景参数调优（并发/分批提交）。

### 2.3 自动化测试

- `jp-nlp` 已新增回归测试（词形扩展与 fallback 行为）。

---

## 3. 主要命令（调用方法）

> 以下命令在项目根目录 `F:\okashi` 执行。

### 3.1 安装依赖

```powershell
pnpm install
```

### 3.2 首次全量建库（推荐）

```powershell
pnpm dev:cli -- rebuild
```

### 3.3 日常增量更新（推荐）

```powershell
pnpm dev:cli -- index
```

### 3.4 搜索

```powershell
pnpm dev:cli -- search 食べる
pnpm dev:cli -- search 重ねる
pnpm dev:cli -- search 心
```

### 3.5 类型检查 / 测试

```powershell
pnpm typecheck
pnpm test
```

---

## 4. 环境变量与路径

### 默认路径

- 音乐库根目录：`data/library`
- SQLite 数据库：`data/okashi.sqlite`

### 可选环境变量

```powershell
$env:OKASHI_LIBRARY_DIR = 'F:\Music\jp'
$env:OKASHI_DB_PATH = 'F:\okashi\data\okashi.sqlite'
$env:OKASHI_SCAN_CONCURRENCY = '4'
$env:OKASHI_COMMIT_EVERY_SONGS = '100'
```

---

## 5. 大库（50GB+）推荐流程

```powershell
Set-Location F:\okashi
$env:OKASHI_LIBRARY_DIR = 'F:\Music\jp'
$env:OKASHI_SCAN_CONCURRENCY = '6'
$env:OKASHI_COMMIT_EVERY_SONGS = '60'
pnpm dev:cli -- rebuild   # 首次
pnpm dev:cli -- index     # 后续日常
pnpm dev:cli -- search 似合う
```

---

## 6. 当前已知说明

- 搜索质量在无 MeCab 环境下依赖 fallback 规则，建议本机可用 MeCab 以获得更稳词形还原能力。
- 分词/索引策略变更后，需执行一次 `rebuild` 才能完全生效。

---

## 7. 结论

截至当前对话，项目已完成到 **P2（可重建、可维护、可增量）**，CLI 检索链路可用，且已具备大规模音乐库的工程化运行能力。