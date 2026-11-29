# 设计说明：`make-skills` 移除 `[yt:]`、多平台 `audioSources` 契约与网易云寻源 Skill

- **对应 PRD**：[prd.md](prd.md)
- **权威决策**：[ADR-0080](../../../docs/adr/0080-multi-source-suta-netease-and-online-playlist-visibility.md)

## 1. 全仓退场并显式拒收 `[yt:]` / `[youtube:]`

- **`lyrics-translator/scripts/lrc_strip.py`**：保留 `YT_SOURCE_TAG_RE` 仅用于识别非法遗留标签，一旦匹配即抛出带行号的明确错误（提示改用 `--youtube` / `--netease` 或 `--sources-file`），退出码 `1`。
- **`lyrics-translator/scripts/lrc_merge.py`**：`METADATA_RE` 移除 `yt|youtube`，并在读取原歌词文件或 `.tmp.txt` 时检测 `[yt:]` / `[youtube:]` 行并直接报错失败。
- **`lyrics-grammar-sidecar/scripts/sidecarlib.py`**：
  - `LRC_METADATA_TAG_RE` 移除 `yt|youtube`；
  - 新增 `assert_no_legacy_yt_tags(lines, source_label)`，并在 `ensure_local_lrc` 与 `project_lrc_content_from_lines` 调用，双保险拒收任何 `[yt:]` / `[youtube:]` 输入；
  - 移除 `extract_and_strip_youtube_sources`；`validate_suta_bundle` 继续拒绝残留在 `.suta` `lrc` 数组中的 `[yt:]` / `[youtube:]` 行。

## 2. 多平台 `audioSources` 规范化与映射文件契约

- **`sidecarlib.py`**：
  - 新增 `normalize_netease_song_id` / `canonical_netease_url`（与 `@okashi/core` 对齐：支持裸正整数、`music.163.com/song?id=`、`/#/song?id=`、`/m/song?id=`、`y.music.163.com/m/song/<id>`，统一输出 `https://music.163.com/song?id=<数字id>`）。
  - 新增 `normalize_audio_sources(netease=(), youtube=())`：去重并保留顺序，省略空数组平台，双平台全空返回 `None`。
  - 新增 `load_sources_manifest(path)` 与 `resolve_manifest_key(output_path, sources_root, manifest)`：解析 `{ "<rel-stem>": { "netease": [...], "youtube": [...] } }`，允许单个平台为空数组 `[]` 但拒绝非法 URL / 非法结构。
- **`v3lib.py`**：
  - `validate_suta_bundle` 同时校验 `audioSources.youtube` 与 `audioSources.netease`。
  - `finalize_suta_bundle` 接收 `extra_netease` 与 `extra_youtube`，合并去重后写入顶层 `audioSources`。
- **`finalize.py`**：
  - 新增 `--netease`（可重复，仅限单曲模式）、`--sources-file`（单曲可选，**多文件批量模式强制要求**）、`--sources-root`（可选，默认 `--sources-file` 所在目录）。
  - **批量强校验**：`len(targets) > 1` 时若缺 `--sources-file` 立即退出码 2；读取映射后在执行任何 `.suta` 写入前逐曲检查，缺失条目或 `netease` 与 `youtube` 均为空时整批中止报错（允许单平台非空条目）。

## 3. 新建 Skill：`sakurauta-netease-source-finder`

- **目录**：`f:\make-skills\skills\sakurauta-netease-source-finder\`
- **边界**：严格只负责本地歌词目录扫描、网易云 EAPI 搜索（复用 SakuraUta `encodeEapi` `/api/cloudsearch/pc` 口径）、Top-5 候选展示与 `audio-sources.json`（含 `"youtube": []` 占位）生成与校验；**零 YouTube 搜索逻辑**。
- **脚本**：`scripts/netease_source_finder.mjs`（纯 Node 内置模块 `node:crypto`/`node:fs`/`node:path`，零第三方依赖），提供 `scan`、`search`、`batch-search`、`validate-manifest` 四个子命令，及离线 `scripts/selftest.mjs`。
