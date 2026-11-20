# 验证记录：词频统计物化、首字/单次词与虚拟列表

日期：2026-11-20

## 1. 静态与包测试

| 命令 | 结果 | 关键证据 |
| --- | --- | --- |
| `pnpm typecheck` | PASS | Scope 10 of 11；core/search/indexer/desktop/cli 全部 Done |
| `pnpm test` | PASS | exit 0；core 85、nlp 124、lyric-parser 63、indexer 129、search 47；CLI 为既有 no-tests 占位 |
| `pnpm check:renderer` | PASS | 606 tests；605 pass / 1 skipped / 0 fail |
| `pnpm check:architecture` | PASS | 12/12 fixtures + 全仓扫描；8 个 arch-gate violations=0 |
| `pnpm check:search-recall` | PASS | 3/3；goldens 未改 |
| `pnpm check:app-shell` | PASS | 5/5；侧栏/路由/绑定/视图文件一致 |
| `pnpm check:prototype-pages` | PASS | 5/5；`playlist` 禁区未被误删 |
| `pnpm check:corpus-revision` | PASS | 场景 1–18 全部断言通过；最终 catalog 18 / token 23 |
| `pnpm check:lyrics-grammar` | PASS | 19/19；标题行变更未破坏 sidecar / projection 契约 |
| `pnpm check:subtitle-pairing` | PASS | synthetic fixture `allPass: true` |
| `pnpm --filter @okashi/desktop build` | PASS | main/preload/renderer 全构建成功 |
| `ESLint（本次变更文件）` | PASS | 62 个改动代码文件，零错误 |
| `pnpm package:desktop` | PASS | `release/SakuraUta-0.80.0-setup-x64.exe` 生成 |
| `pnpm check:packaged-desktop` | PASS | version 0.80.0 / mode packaged；资源白名单与无个人数据通过 |

## 2. 真实库修复与性能

数据库：`F:\SakuraUta\data\okashi.sqlite`。

根因与修复：

- `lyric_tokens.lang` 是行路由语种，不是词条语言。含假名的混排行中的纯拉丁 token
  会以 `lang='ja'` 入库；修复前真实库有 14,126 条此类 token（如 ADAMAS / I / LOVE）。
- 另有 1,637 条首部「标题 - 艺人」行被当作歌词。ADAMAS / ACG / AHEAD 的具体样本均来自
  这类行，不是整曲误标。
- 修复后 `rebuildWordStats` 按 `isWordStatsWordForLanguage` 过滤统计 cohort；
  `lyric-parser` 以窄规则排除标题行；`containsKana` 不再把 `・` / `ー` 等标点当假名。

全量重建：

- 2026-11-20 通过桌面端 `/api/settings/rebuild` 执行一次：`1966` 首、`42.9s` 完成；
  后续 enrich 完成、无失败。
- `lyric_tokens`：921,399 行；`song_lyrics`：187,665 行；
- `word_stats_by_song`：272,745 行；`word_stats_library`：70,047 行；
  `word_stats_totals`：428 行；`word_stats_meta`：1 行，`schema_version=2`。
- 日语 `word_stats_library` content 口径纯拉丁词条：**0**；`lyric_tokens` 中仍有 12,050 条
  `lang='ja'` 拉丁 token（保留给行学习/搜索，不再进入日语统计）。
- 标题样本 `LiSA - ADAMAS`、`前田愛 - keep on`、`水木一郎... - GO AHEAD...` 的早期标题行
  已不在 `song_lyrics`。

最终查询（Electron renderer，POST 直测）：

| 场景 | 实测 |
| --- | --- |
| 曲库第一页（500 条） | 29.5ms |
| 曲库第二页（offset 500） | 27.9ms |
| 首字「か」 | 11.6ms |
| 只出现一次 | 62.4ms |

汇总：

- 日语实词：`1468 首 / 290725 次 / 19898 个词`；单次词 `7703`。
- 首字「か」：`1442 首 / 14263 次 / 1149 个词`；其单次词 `397`。
- 英语实词：`792 首 / 37522 次 / 3223 个词`。

## 3. Electron 实机

`pnpm probe:landing`：34/34 通过。覆盖侧栏/路由/七页导航、词频统计页虚拟列表渲染、
`scope=playlist` API（空队列/真实 songId）、搜索结果与命中选中、入队播放/面板关闭。
捕获的 11 条 warning 全部是 Electron CSP 环境提示，无应用来源 error。

CDP 功能实测：

- 日语首字弹窗：48 个 option（全部 + 46 音 + 其他），5×10 五十音布局；
  选择「か」后首屏 18 行，设置单次词后汇总保持 `1442 首 / 14263 次 / 1149 个词`。
- 在「か」筛选下开启单次词：所有可见行次数均为 `1`；汇总在切换前后逐字不变；
  footer `已显示 397 / 397`，全库单次词为 7703。
- 虚拟列表：整个曲库首屏 18 行；连续翻页到 1000/1500/2000 条时 DOM 行数 24，均 ≤50；
  可见单词无重复；footer 随 offset 递增。
- 语言切换：用 CDP `Input.dispatchMouseEvent` 的真实 pointer 序列完成「日语 → 英语」；
  英语首字弹窗 27 个 option（全部 + A-Z）、6 列布局，选择「A」得到
  `again / alright / ani`；切回日语后首字自动重置为「首字」，平假名/罗马音列恢复。
- 日语单次词页面：汇总 `1468 首 / 290725 次 / 19898 个词`，首屏 18 行，
  可见词 `1度 / 〇 / あいびき / あいり ...`，拉丁词数量为 0；footer `已显示 500 / 7703`。
- 行点击：首行「愛」打开词典弹窗（明鏡 + Jitendex 结果）；行内「搜词」跳到
  `#/search`，搜索框值为「愛」。
- 关闭态/打开态与最终页面截图已人工检查；截图只在系统临时目录。

## 4. 打包态

- `pnpm package:desktop`：PASS，重新生成 `release/SakuraUta-0.80.0-setup-x64.exe`。
- `pnpm check:packaged-desktop`：PASS，version 0.80.0 / mode packaged；资源白名单与无个人数据。
- 300 首临时夹具（`OKASHI_APP_ROOT` + 独立 `OKASHI_TEST_USER_DATA_DIR`）在最新打包产物上重跑：
  `/api/info` = `0.80.0 / packaged`；`POST /api/settings/rebuild` 完成 `300/300`、
  `failed=0`；四张 `word_stats_*` 表存在，meta `schema_version=2`、`source_token_rows=0`；
  `/api/word-stats` 返回 200 空结构。无分词词典时派生表为空是预期结果。
- 本轮未重复执行“重建中取消 → 立即重启”的打包夹具步骤；该路径仍由已有 worker 锁测试与
  `desktop-index.md` 的打包回归清单覆盖。

## 5. 备注

- 临时夹具与截图均在系统临时目录，不提交。
- `pnpm check:packaged-desktop` 在旧 0.76.1 安装包上会报版本不符；重新 `pnpm package:desktop`
  后通过。这是版本门禁，不是本次代码失败。
- 全仓 `pnpm lint` 会扫描历史 `.trellis/.backup-*` 内的第三方脚本并产生 2236 个既存错误；
  本次 62 个改动代码文件单独跑 ESLint 为零错误。`git diff --check` 同样通过。
- 未执行 git commit；提交前需要用户确认。
