# Technical Design: `.suta` 歌词学习包（Lyric Study Bundle）

## 1. 容器契约（`@okashi/core`）

- 文件扩展名：`.suta`；读取上限 `MAX_SUTA_BUNDLE_BYTES = 6 * 1024 * 1024`（6 MiB）。
- UTF-8 纯文本 JSON，顶层必含 4 键 + 可选 1 键（`formatVersion` 保持 `1`）：
  - `schema`: `"sakurauta.lyric-study-bundle"`
  - `formatVersion`: `1`
  - `audioSources`（可选）: `Record<string, string[]>`（键符合 `/^[a-z][a-z0-9_-]*$/`，值为非空行字符串数组；无外链时生成端省略，读取端对 `{}`/空数组规范化并忽略未知平台键）
  - `lrc`: `string[]`（非空，每项为不含 `\r`/`\n` 的字符串，至少一行非空白文本，不得含 `[yt:]`/`[youtube:]`）
  - `grammar`: ADR-0078 Schema v3 `GrammarAnalysisV3`（容器层只检查属性存在，不校验内部结构）
- 失败码扩展至 `GrammarSidecarInvalidCode`：`unsupported-bundle-version`、`bundle-invalid`。

## 2. 扫描与入库（`@okashi/indexer`）

- `scanner.ts` 收集 `lyricsDirs` 下所有 `.suta` 与 `.lrc` 文件，按 `songId`（去扩展名相对路径）归并。
- 对每个 `songId`：若存在 `.suta`，无论校验是否通过都认领该 `songId`，绝不再回退读同目录 `.lrc`；并存时记录 `console.info`。
- `.suta` 读取检查 `lstat` 拒绝 symlink、大小 ≤ 6 MiB、容器校验合法；无本地音频时遍历 `container.audioSources?.youtube ?? []` 经 `normalizeYoutubeVideoId` 取首条有效 `videoId`（遇无效项记 warn，全无效则跳过）；绝不回读 `container.lrcText` 中的 `[yt:...]`。普通 `.lrc` 继续走 `extractLrcMediaSource`。
- `batchWriter.ts` 的 `parseSongForIndex` 对 `.suta` 先 `parseSutaContainer` 再 `parseLrcWithStats(container.lrcText, song.songId)`。

## 3. 桌面端读写与调轴（`apps/desktop`）

- `grammarSidecar.ts` 移除独立 `.json` 查找逻辑：`textPath` 为 `.lrc` 时返回 `missing`（带 LRC `contentHash`）；为 `.suta` 时校验容器并解析内嵌 `lrcText` 投影，再校验 `rawGrammar`（拒绝 v1/v2 → `unsupported-schema-version`；`validateGrammarAnalysisV3` + `anchorGrammarAnalysisToLrc`）。
- `fileResolver.ts` 在 `readLyricsMetadataFile` 支持 `.suta`：提取 `lrcText` 送入 `parseLrcMetadataContent` 后过滤残留 `yt`/`youtube` 标签，并从 `container.audioSources?.youtube` 为每条有效项生成 `YouTube 音源` 元信息行（`href: https://youtu.be/<videoId>`）；`sourceFingerprint` 取 `.suta` 文件整体 sha256。
- `lyricsTimelineFileEditor.ts` 支持 `.suta`：把 `container.lrcLines.join('\n')` 传入 `applyLrcTimelineEdit`，保留原行数组末尾语义（不因尾随 `\n` 增空行），原样保留 `container.audioSources` 与 `rawGrammar` 经 `serializeSutaBundle` 原子写回；撤销快照保存完整原 `.suta` Buffer。
- `libraryIndexer.ts` 监听 `'.suta'`；`workspaceConfig.ts` 目录校验认 `.lrc` 或 `.suta`；Renderer 提示文案对齐 `.suta`。

## 4. `make-skills` 流水线改造（`f:\make-skills`）

- `lyrics-translator`：`lrc_strip.py` 剥离 `[yt:...]`/`[youtube:...]` 标签；`lrc_merge.py` 把 `yt|youtube` 加入 `METADATA_RE` 并新增 `--output` 支持写到 `<workdir>/bilingual.lrc` 而不修改非 `.lrc` 原文件。
- `lyrics-grammar-sidecar`：
  - 新增 `lyric-study-bundle.schema.json`（含可选 `audioSources`）；
  - `sidecarlib.py` / `extract_bilingual.py` 校验输入必须带时间轴且拒绝 `.suta`；
  - `v3lib.py` / `finalize.py` 内部延续无时间轴 v3 审计链，最终从合成双语 LRC 抽离 `[yt:]`/`[youtube:]` 行并合并 `--youtube` 归一化为洁净 `https://youtu.be/<id>` 写入顶层 `audioSources.youtube`（无外链时省略），核对 `contentHash` 一致后原子输出 `<song>.suta`（`validate_suta_bundle` 拒绝 `lrc` 内嵌 `[yt:]`）；
  - `validate_all.py` 校验 `.suta` 全链路并通过后，按 `--source-input` 与 `--no-keep-lrc` 处置原文件（`.lrc` 默认保留、`--no-keep-lrc` 删除；非 `.lrc` 自动删除）。
- `sakurauta-lyrics-workflow` 更新各阶段命令衔接上述契约。

## 5. 兼容性与回滚

- 遵循 ADR-0038 / ADR-0078 零历史兼容基线，不保留独立 `.json` 双读。
- 存量 `.lrc + .json` 由用户确认路径后以临时迁移脚本合并为 `.suta`。
