# 验证记录：Token 级混合语种工程

日期：2026-11-20

## 1. 静态与包测试

| 命令 | 结果 | 关键证据 |
| --- | --- | --- |
| `pnpm typecheck` | PASS | Scope 10 of 11；所有包与 desktop Done |
| `pnpm test` | PASS | core 85、nlp 136、lyric-parser 63、indexer 133、search 50 |
| `pnpm check:renderer` | PASS | 609 tests；608 pass / 1 skipped / 0 fail |
| `pnpm check:architecture` | PASS | 12/12；8 个 arch-gate violations=0 |
| `pnpm check:search-recall` | PASS | 3/3；查询候选 golden 未漂移 |
| `pnpm check:lyrics-grammar` | PASS | 19/19；行路由与 sidecar 未被 token 级混合破坏 |
| `pnpm check:subtitle-pairing` | PASS | synthetic fixture `allPass: true` |
| `pnpm check:app-shell` | PASS | 5/5 |
| `pnpm check:prototype-pages` | PASS | 5/5 |
| `pnpm check:corpus-revision` | PASS | 场景 1–18 全过 |
| `pnpm --filter @okashi/desktop build` | PASS | main / preload / renderer 全构建成功 |
| ESLint（本次 20 个代码改动文件） | PASS | 零错误 |
| `pnpm package:desktop` | PASS | `release/SakuraUta-0.80.0-setup-x64.exe` 生成 |
| `pnpm check:packaged-desktop` | PASS | 0.80.0 / packaged；资源白名单与无个人数据 |

## 2. Token 级行为

- `packages/nlp/tests/mixed-script.test.ts`：拉丁短语、日/中/韩源语言段、neutral 间隙、
  `Écoute` 等非 ASCII 拉丁起点、`forcedLanguage` 调试、`analyzeForSearch` 行级路径均通过。
- `packages/indexer/tests/mixed-token-language.test.ts`：混合行落库为 ja+en；旧
  `line_token_cache` 不命中；`v10-mixed` key 含英语 analyzer id；重复 rebuild 幂等。
- `packages/search/tests/mixed-language.test.ts`：英语 lemma 命中日文混排行，保留每个
  token 的 `lang`；日语查询不误命中英语 token。
- `apps/desktop/tests/mixed-token-word-card.test.mjs`：混合行英文 token 的词卡、词级
  TTS/Anki 目标按 en；原日文行 origin 保留。
- `apps/desktop/tests/line-token-lookup.test.mjs` / `metadata-romaji.test.mjs`：
  ja 行返回 ja+en 混合 token；ruby/romaji 只取 ja token。

## 3. 真实库（当前 `data/okashi.sqlite`）

通过桌面端 `/api/settings/rebuild` 全量重建 `1966` 首，耗时 `39.0s`，`failed=0`；
后台 enrich 约 `7s` 完成，无错误。

| 指标 | 实测 |
| --- | --- |
| `lyric_tokens` | 921,530 |
| `song_lyrics` | 187,665 |
| `word_stats_by_song` | 276,190 |
| `word_stats_library` | 71,209 |
| `word_stats_totals` | 429 |
| `word_stats_meta.schema_version` | 2 |
| `line_token_cache` `v10-mixed` key | 110,719 |
| 旧 `line_token_cache` 行（保留但不读取） | 410,803 |
| 日语榜 `lang='ja'` + 拉丁 base_form | 0 |

汇总：

- 日语 content：`1468 首 / 287751 次 / 19666 词`，单次词 `7663`。
- 英语 content：`1124 首 / 45775 次 / 3819 词`。
- 日语榜不含 `love` / `thank` 等混排行英文词；英语榜包含 `love` / `go` / `time` /
  `world` 等混排行英文词。

真实 API：

- `GET /api/line-tokens?songId=LiSA - ADAMAS&time=71.13` → `language='ja'`，
  tokens 为 `It(en) / 's(en) / time(en) / 一(ja) / 個(ja) / の(ja) / 祈り(ja) / が(ja)`。
- 同一行的 `rubyText` 保留日文 ruby，`romajiText` 只输出 `ichi ko no inori ga`，
  不混入英语。
- `POST /api/word-stats` 日语/英语请求均返回 200；英语榜随混排行 en token 增加。
- 真实库英语搜索 `love`：命中 `165` 条含日文文字的混排行，每条命中 token 均为
  `lang='en'`；样本 `どこなの (love love love)`、`LOVEという 歌を(it's like a love letter)`。

## 4. Electron 实机与打包

- 最新 dev 实例 `pnpm probe:landing`：34/34 通过；七页导航、词频页虚拟列表、
  搜索命中/播放面板与 console 断言全通过（11 条 CSP warning，无应用 error）。
- `pnpm package:desktop` 与 `pnpm check:packaged-desktop` 通过。
- 本轮未在最新打包产物上重复 300 首临时夹具的 rebuild/取消重建脚本；真实库全量
  rebuild、包测试与 `check:packaged-desktop` 已覆盖代码和资源层。下次改索引族 worker
  时仍应按 `desktop-index.md` 补跑打包夹具。
- 混排行词卡 / 词级 TTS / Anki 由 composable 与 API 单测覆盖；本轮未做最新 dev UI 的
  手动点选回归。

## 5. 备注

- 旧 `line_token_cache` 行未删除，但 `v10-mixed` key 不会命中；不写旧库回填。
- 部署/换库后的必需动作是完整 rebuild + 后台 enrich。
- 本次未 commit；由主会话在用户确认后提交。
