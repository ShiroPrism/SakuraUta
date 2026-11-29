# `make-skills`：移除 `[yt:]` 支持、新增 `--netease` / `--sources-file` 契约与网易云寻源 Skill

- **父任务**：`11-29-multi-source-suta-netease`
- **权威决策**：[ADR-0080](../../../docs/adr/0080-multi-source-suta-netease-and-online-playlist-visibility.md)（关联 ADR-0079）
- **目标仓库**：`f:\make-skills`
- **状态**：planning（实施前须完成 `design.md` 与 `implement.md` 评审再执行 `task.py start`）

## 需求与约束

### 1. 全仓移除 `[yt:...]` / `[youtube:...]` 解析支持并明确拒收
- `lyrics-translator`（含 `lrc_strip.py`、`lrc_merge.py` 等）、`lyrics-grammar-sidecar` 与 `sakurauta-lyrics-workflow` 均不再解析、剥离或转换 `[yt:...]` / `[youtube:...]` 标签。
- 当输入歌词文件包含 `[yt:...]` 或 `[youtube:...]` 标签时，各阶段脚本直接明确报错拒收。

### 2. 映射文件契约与 `finalize.py` / `sakurauta-lyrics-workflow` 改造
- **极简同构映射文件（`audio-sources.json`）**：以相对于目录的去扩展名路径（扁平目录为文件 stem）为键，值与 `.suta` 顶层 `audioSources` 同构（`{ "netease": [...], "youtube": [...] }`）。
- **单曲模式支持**：
  - `finalize.py` 新增 `--netease <url-or-id>`（可重复，规范化为 `https://music.163.com/song?id=<数字id>`）与 `--sources-file <path>`；保留 `--youtube <url-or-id>`（规范化为 `https://youtu.be/<11位id>`）。
  - 单文件执行 `sakurauta-lyrics-workflow` 时，允许用户传 `--youtube` / `--netease`、传 `--sources-file`，也允许不传任何外链（产出不含 `audioSources` 的纯本地 `.suta`）。
- **多文件批量模式强校验**：
  - 执行批量处理时**强制要求**提供 `--sources-file`（缺省直接报错）。
  - 允许单平台曲目（`netease` 与 `youtube` 之一为空数组），但若映射文件中找不到批次中某首歌的条目，或某首歌的 `netease` 与 `youtube` 均为空，直接报错中止。
- 支持同一曲目同时写入合并去重后的 `netease` 与 `youtube` 规范链接列表，无任何链接时省略 `.suta` 顶层 `audioSources`。

### 3. 新建网易云单平台寻源 Skill（`sakurauta-netease-source-finder`）
- 仅负责本地歌词目录到网易云单曲链接的检索与映射文件生成，**不包含任何 YouTube 搜索逻辑**。
- 扫描指定本地歌词目录（支持相对路径 key 与参考时长提取），调用项目已知网易云搜索接口为每首歌拉取 Top-5 候选（展示歌名、艺人、专辑、时长与 VIP/试听标记）。
- 由 Agent 结合文件名、艺人、时长与版本特征核对挑出最匹配的规范网易云链接（`https://music.163.com/song?id=<数字id>`），明确标出存疑或未命中的曲目供用户复核。
- 输出格式整洁的 `audio-sources.json`（填入已确认的 `netease` 数组并预留 `"youtube": []`），方便用户直接发给网页版任务模式 Gemini 补全 YouTube 链接后再喂回 `sakurauta-lyrics-workflow`。

### 4. 文档与自测纪律
- 所有新增与修改的 Markdown 文件须符合 `f:\make-skills\AGENTS.md` 规范，并通过 `npm run format:md` 与 `npm run check:md`。

## 验收标准

- `lyrics-translator`、`lyrics-grammar-sidecar` 与 `sakurauta-lyrics-workflow` 对任何携带 `[yt:...]` 或 `[youtube:]` 标签的输入均显式报错拒收。
- `finalize.py` 与工作流自测覆盖：
  - 单文件无外链（省略 `audioSources`）、单文件 `--netease` / `--youtube` 合并去重与规范化、单文件 `--sources-file`；
  - 多文件批量缺 `--sources-file` 报错、漏曲报错、双平台全空报错、单平台有效放行、双平台完整注入与 `.suta` 容器校验通过。
- `sakurauta-netease-source-finder` 能从本地歌词目录检索网易云 Top-5 候选、辅助挑歌并生成合法 `audio-sources.json`（含 `"youtube": []`），且不含任何 YouTube 搜索依赖或指令。
- `f:\make-skills` 下 `selftest.py`（含新增回归用例）及 `npm run check:md` 全部通过。
