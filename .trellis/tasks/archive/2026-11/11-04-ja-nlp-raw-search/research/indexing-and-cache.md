# Research — 索引、路由与缓存现状

## 结论摘要

- 当前索引器对所有非译文行写兜底 token；enrich 再给 ja/ko/zh/en 写真 token 并写 `line_token_cache`。
- 只有日语路由需要保留；非日语行应只写 `song_lyrics.original_text`，不进入 token / cache / enrich。
- 不需要缓存版本迁移：非日语行不再构造 key，旧非日语缓存永不读取；旧日语缓存继续可用。
- 不需要 DB schema 变更；`song_lyrics` / `lyric_tokens` 的分离正好承载“原文全量 + token 仅日语”。

## 证据

### 路由

- `packages/jp-nlp/src/language.ts:70-92` `detectLanguage()`：假名→ja、谚文→ko、汉字→zh（`songPrimary==='ja'` 时覆写 ja）、拉丁→en、其他→null。
- `packages/jp-nlp/src/language.ts:99-116` `detectSongPrimaryLanguage()`：含假名行占比 ≥ 0.3 → ja。
- `packages/jp-nlp/src/language.ts:122-130` `isLikelyJapaneseText()`：查询侧闸门（不是索引侧官方语种判定）。

### 阶段一

- `packages/indexer/src/index.ts:827-900` `prepareBatchForCommit()`：
  - `:849-854` 按歌计算 `songPrimary`；
  - `:858-868` 为所有行构造 `lineTokenKey`；
  - `:873` 批量读缓存；
  - `:880-886` 缓存命中复用，否则 `tokenizeFallback()`；
  - `:887` 交给 `buildRecordsFromTokens()`。
- `packages/jp-nlp/src/index.ts:375-402` `tokenizeFallback()`：整 chunk、`pos='unknown'`、按 `detectLanguage` 设 lang。
- `packages/indexer/src/index.ts:929-988` `buildRecordsFromTokens()`：每行先写哨兵记录 `base:''` 承载 `original_text`；译文行跳过 token；其余 token 过 `isLyricToken()`。
- `packages/indexer/src/index.ts:990-1048` `upsertWithDb()`：写 `song_lyrics` + `lyric_tokens`；`lang ?? 'ja'`。

### 缓存

- `packages/indexer/src/index.ts:105-118` `lineTokenKey()`：`LINE_TOKEN_KEY_PREFIX + jaDictKind + ':' + route + ':' + trim/NFC`。
- `packages/indexer/src/index.ts:905-927` `readLineTokenCache()`：JSON 损坏视为未命中。
- `packages/indexer/src/index.ts:1284-1450` `enrichTokensUnlocked()`：
  - `:1311-1321` 内存映射 `original_text → lyric ids`；
  - `:1327-1347` 逐行路由 + key + `keyToRoute`；
  - `:1349-1366` 按 `availableLanguages` 过滤 misses（en/null 不受词典约束）；
  - `:1371-1377` 写缓存；
  - `:1380-1437` 删旧 token、写新 token。
- `packages/indexer/src/index.ts:561`（rebuild）与 `:704`（index）只跑 `pruneTranslationTokens()`，不清 `line_token_cache`。
- `packages/indexer/src/index.ts:233-261` `pruneTranslationTokens()`：只删译文行 token，保留 `song_lyrics`。

### 远程投影

- `packages/indexer/src/index.ts:1788-1844` `projectRemoteTrackUnlocked()`：LRC → 行级路由 → `line_token_key` 缓存 / 兜底 → `buildRecordsFromTokens()` → `upsertWithDb()`。与本地索引同一条写路径。

### Schema

- `packages/indexer/src/index.ts:1475-1498`：
  - `song_lyrics(id, song_id, timestamp, original_text, media_kind, end_sec)`
  - `lyric_tokens(lyric_id, token_index, surface, reading, base_form, pos, lang, PK(lyric_id, token_index))`
- `packages/indexer/src/index.ts:1550-1556` `line_token_cache(text_key PK, tokens_json, updated_at)`。
- `packages/indexer/src/index.ts:1523-1548` 索引：`song_lyrics(song_id,timestamp)`、`lyric_tokens(base_form/reading/surface/lyric_id)`。

### 译文 / 字幕

- `packages/core/src/lyric-text.ts:88-113` `classifyTimedLyricLines()`：按毫秒分组，组内第 1 条正文、其余译文。
- `packages/indexer/src/index.ts:184-222` 私有 `classifyStoredLyricRows()`：先按 `song_id` 分组，再调用 core 分类；被 `pruneTranslationTokens` 与 enrich 共用。
- `packages/indexer/src/index.ts:788-805` 视频只取 `role='text'`；字幕译文轨不入库。
- `packages/indexer/src/index.ts:949-980` 每行记录带同一 `endTime`；`upsertWithDb` 取 `first.endTime`。

### 测试

- `packages/indexer/tests/indexer.test.ts`：建库 / 增量 / schema / enrich / 非歌词。
- `packages/indexer/tests/translation-token-policy.test.ts`：四路径译文零 token。
- `packages/indexer/tests/enrich-language-availability.test.ts`：缺词典跳过 enrich。
- `packages/indexer/tests/subtitle-pairing.test.ts`：字幕配对。
- `packages/indexer/tests/remote-project.test.ts`：远程投影。
- `packages/jp-nlp/tests/lindera.test.ts:62-100`：songPrimary / 路由 / en。

## 设计含义

1. 最小且安全的 gate 点：
   - 阶段一 `allKeys` / `tokensPerLine`；
   - enrich `keyToOriginals` / `misses` / cache/token 写入；
   - 远程投影；
   - `upsertWithDb()` 的 token 过滤（最后一道写入口）。
2. 不升缓存前缀：非 ja 行不再构造 key，旧非日语缓存永不读取；旧日语缓存继续可复用。
3. 不写非日语 token 清理 / 迁移：旧 DB 需要干净数据时执行一次 rebuild。
4. `classifyStoredLyricRows()` 应上移到 core，供 indexer 与 `@okashi/search` 共用；否则原文搜索会复制“同时间戳第 2 条是译文”的第二份规则。
5. 不需要 schema 变更；`song_lyrics.original_text` 已是全量原文载体。
