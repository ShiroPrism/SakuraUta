# 实施计划：`11-29-make-skills-netease-sources`

1. 在 `f:\make-skills\skills\lyrics-translator\scripts\lrc_strip.py` 与 `lrc_merge.py` 移除 `[yt:]` / `[youtube:]` 剥离与保留，改为明确报错拒收。
2. 在 `f:\make-skills\skills\lyrics-grammar-sidecar\scripts\sidecarlib.py`：
   - 移除 `yt|youtube` 元数据豁免及 `extract_and_strip_youtube_sources`；
   - 新增 `assert_no_legacy_yt_tags` 并在 `ensure_local_lrc` 与 `project_lrc_content_from_lines` 中强制拦截；
   - 新增 `normalize_netease_song_id`、`canonical_netease_url`、`normalize_audio_sources`、`load_sources_manifest`、`resolve_manifest_key`。
3. 在 `f:\make-skills\skills\lyrics-grammar-sidecar\scripts\v3lib.py` 与 `finalize.py`：
   - 校验 `audioSources.netease`；
   - 支持 `--netease`、`--sources-file`、`--sources-root`；
   - 批量模式强制要求 `--sources-file` 且逐曲校验非双空，单曲模式可选传参或省略。
4. 新建 `f:\make-skills\skills\sakurauta-netease-source-finder\`（`SKILL.md`、`scripts/netease_source_finder.mjs`、`scripts/selftest.mjs`）。
5. 更新 `lyrics-translator`、`lyrics-grammar-sidecar`、`sakurauta-lyrics-workflow` 与根目录 `README.md`，扩展 `selftest.py` 回归用例。
6. 运行 `selftest.py`、`selftest.mjs`、`npm run format:md`、`npm run check:md` 及跨仓 `.suta` 解析冒烟。
