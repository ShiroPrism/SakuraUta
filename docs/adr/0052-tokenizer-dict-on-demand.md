# ADR-0052: 分词词典按需下载——安装包不内置词典

> ADR-0089 修订第 1、5 条，改为仅随包提供只读 IPADIC；全新配置直接进入设置页查看并管理分词词典。其余词典继续按需下载。

- 状态：已接受（2026-11-02）

## 背景

- 0.51.0 起安装包内置 IPADIC / ko-dic / cc-cedict 三套词典，首次启动复制到 userData。实测 resources 约 150MB，userData 再复制一份，词典占用约 300MB。
- 设置页与下载 API 只暴露四套日语词典；ko/zh 在 catalog 中但不可下载，因此不能先删内置词典。
- 缺词典时 `enrichTokens` 会把 `tokenizeFallback` 结果写进 `line_token_cache`；`rebuild` 不清该表，后下载词典也会命中坏缓存。
- `LinderaAnalyzer.getLang` 把缺失词典缓存为 `null`；下载后不重建分析器实例不会恢复。
- 0.51.0 已明确把「首次启动向导」列为后续任务；本次不做。

## 决策

1. **安装包不内置任何分词词典**：删除 `extraResources` 中的三套 `lindera-*` 与 `workspaceConfig` 的首启复制；userData 的 `data/dicts` / `data/dicts-cache` 目录仍创建。
2. **设置页/API 管理六套词典**：日语四套保留「选用 → 重建 → 生效」；ko/zh 只下载/重下，不参与 `desired` / `effective` / `rebuildRequired`。
3. **缺语言词典时 enrich 跳过**：ja/ko/zh 词典不可用的行不分析、不写 `line_token_cache`、不写 token；en 与纯符号行不变；阶段一（ADR-0007）与远程投影不变。
4. **下载完成后的收敛**：查询侧串行重载（清 `previewAnalyzers`）；仅在「无待重建的日语切换」且「下载的是 ko/zh 或当前生效的日语词典」时排一次后台 `reproject → enrich`（不跑 backfill）。非生效日语词典只重载。
5. **不做启动引导页**：设置页是唯一权威下载入口；播放面板分词标签在生效日语词典缺失时给非阻塞提示。
6. **允许删除本地词典**：设置页可删除已下载词典（目录 + 当前绑定版本的缓存 zip）；下载 / 重建 / 索引收尾中拒绝（409）。删除生效日语词典会提示「分词/注音降级，直到重新下载」；不删除曲库、索引、已生成 token 或用户词典。

## 后果

### 正面

- 安装包不再携带三套词典（压缩资产约 38MB；resources 约 150MB），首启不再把词典复制到 userData，安装后词典占用从约 300MB 降到按需下载的体积。
- ko/zh 终于有下载入口；新装环境不再依赖 `pnpm fetch:dicts`。
- 缺词典的 fallback 不再污染 `line_token_cache`，下载后 enrich 可自愈。
- 下载后查询侧立即生效；试跑分析器的 `loaded:null` 缓存被清掉。
- 用户可以删除不再需要的本地词典释放空间；删除是显式动作，不会静默清理。

### 负面 / 需要接受

- **首启无网络时降级**：应用仍可扫描/播放，但分词、注音、罗马音与基于分词的搜索不可用；用户需到设置页下载。本次不做本地导入/镜像。
- 下载依赖 GitHub Releases 的可达性；沿用现有错误/重试，不新增镜像。
- 既有 `line_token_cache` 中历史 fallback 行不在本次自动清理范围；需要时清缓存/重建。
- 删除生效日语词典后，查询侧会降级到兜底 token，直到重新下载；索引中已有结果保留，不需要重建。
- 既有用户不受影响：userData 里已复制的词典继续存在，不重新下载。

### 回滚

- 恢复 `extraResources` 三套词典与 `workspaceConfig` 的播种逻辑即可回到内置模式；CJK 下载、缺词典跳过、重载钩子等代码改动向后兼容。
- 历史 ADR（0020 / 0.51.0）不改写，本 ADR 记录反转与原因。

## 备选方案

- **保留 IPADIC 内置**：体积省得少（约 46MB 解压 / 10.5MB 压缩），但首启离线可用；本次未采用，若首启离线成为硬要求可回滚为「只内置 IPADIC」。
- **首启全屏引导**：体验更完整，但用户明确暂不做；本次用设置页 + 非阻塞提示。
- **本地 zip 导入 / 镜像**：解决离线与 GitHub 不可达，但增加一条资产导入路径；后续再做。

## 参考

- ADR-0020（分词词典选择、schema-driven、desired/effective）
- ADR-0007（两阶段入库）、ADR-0039（架构收口）
- `change-log/0.51.0.md`（内置词典打包的原始决策）
- `.trellis/tasks/11-02-tokenizer-dict-on-demand/`
- `tests/check-packaged-desktop.mjs`（resources 不含 `lindera-*` 的反向断言）
