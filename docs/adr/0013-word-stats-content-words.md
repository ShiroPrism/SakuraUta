# ADR-0013: 歌词词频统计口径——实词默认、词典形聚合、众数读音词性、跳转搜词

- 状态：已接受（2026-08-28）
- 相关任务：`.trellis/tasks/08-28-lyric-word-stats`

## 背景

「歌词统计」页自 0.10.x UI 重构起只有 mock 表格。接真实数据时需要回答四个口径问题：统计什么词、怎么聚合、一个词多个读音/词性怎么显示、点击单词去哪里。

实测数据（1490 首歌 / 46.5 万 token）：

- 原始频次榜首全为虚词（の 14547 / て 13862 / に 11411 / を 9232 / だ 8899），对词汇学习几乎无价值。
- 3.8 万个 `pos='unknown'` 兜底 token（两阶段入库占位，ADR-0007），语义不可信。
- 1983 个词典形存在多读音（日／陽／ひ…），91 个跨大类词性。
- 数据库无播放列表表；「当前播放列表」只有运行时的播放队列可对应。

## 决策

1. **默认只统计实词**：`pos LIKE '名詞%' / '動詞%' / '形容詞%' / '副詞%'` 四类计入默认视图；提供词性筛选下拉（名词/动词/形容词/副词/全部）。任何口径下都排除 `lang != 'ja'`、`pos = 'unknown'`、記号、空 `base_form`。虚词不在默认视图出现，但可通过「全部」查看。
   - **0.17.3 修订（ADR-0017）**：本条声称"任何口径都排除 記号"当时**只有文档没有实现**（SQL 仅 `lang='ja'` + `pos!='unknown'` + `base_form!=''`），「全部」口径实际混入 `：`/`「`/`」` 等记号 token；同时 0.17.1 让未知词保留 `unk.def` 真实词性后，IPADIC 把 ASCII 符号串标成 `名詞-サ変接続`，`(` `)` `-` `?` 等以"名词"身份进入实词榜（`(` 曾居第 2）。现由「歌词文字判定」统一兜底：标点/符号/空格在任何口径下都不计入，**「全部」口径只放开虚词**。判定为 `@okashi/core` 的 `isLyricToken`（词性黑名单 ∩ 字母数字白名单），入库与统计共用；署名行（`词：`/`曲：`/`编曲：`）另在解析层整行排除。
2. **按词典形（base_form）聚合**，与搜索匹配语义一致（搜「食べた」命中「食べる」）；占比分母为当前范围 + 当前筛选下计入的 token 总数。
3. **多读音/多词性取众数**：同一词典形出现次数最多的 reading 与 pos 作为展示值。接受误差（如多音词展示最常用读音）；点击跳转搜词后，查询信息条给出该词规范分析，形成互补。
   - **0.12.1 读音修正**：实测发现众数读音常来自活用形表层（知る 家族：知ら 335 次 > 知る 63 次 → 众数 しら），展示错误。修正为以 JMdict（`data/jmdict-eng-3.6.2.db`）按原型查候选读音：众数在候选中则保留（保护 君 くん/きみ 类语境众数），否则取词典首候选，词典无匹配保持众数。读音索引进程内懒加载一次（全表流式遍历 ~1s、留存 ~36MB；等值查询不走索引且漏配多值单元格，实测更慢），词典缺失失败开放。词性仍取众数，不做词典校正。
4. **点击交互 = 跳转搜词页自动搜索**：复用 `runSearchFromHistory` 既有通路（置词 + 触发搜索 + 计入历史），不在统计页内嵌结果面板。返回经侧边栏导航；`useWordStats` 状态挂在 App.vue，返回不丢筛选与数据。不为此引入导航历史栈。
   - **0.12.1 拆分**：行点击默认动作改为查看词典释义——复用 `WordDetailPopup` 与 `/api/word-detail`（弹窗状态挂 `useWordStats`，不新写组件）；跳转搜词移到行末「搜词」图标列（`Search` 图标，`@click.stop` 沿用原 `select` 事件链）。两动作互斥，图标点击不触发弹窗。
5. **「当前播放列表」范围 = 当前播放队列歌曲集合**（渲染进程 `playbackQueue` 去重 songIds 传参过滤）；队列为空时空态提示。沿用控件既有文案，不做术语重命名（队列/歌单区分见 ADR-0012 术语约定）。
6. **查询逻辑落 `packages/search`**（`SqliteSearchService.wordStats`），罗马音在后端端点用 `toRomajiFromKana` 生成；不新建索引、不改 schema、不物化统计表（46 万行实时聚合 < 200ms）。

## 后果

- 默认视图的「占比」是实词内部占比；切到「全部」时分母含虚词，同一词的百分比会变小——由筛选控件在 UI 上自解释。
- 实词去重约 1.4 万条，采用默认前 200 条 + 加载更多的前端截断，避免万级 DOM 行。
- 兜底 token（pos=unknown）永久不计入统计；若未来富化质量提升希望纳入，需要显式修改口径。
- 回滚：纯新增端点与前端改造，无数据迁移，git revert 即可。

## 术语约定

- **词频统计（word stats）**：按词典形聚合的歌词用词频次统计，数据源 `lyric_tokens`，端点 `/api/word-stats`。
- **实词口径**：名詞/動詞/形容詞/副詞四大类前缀；与 `searchEngine.ts` 的 `isContentTokenPos`（排除法）互为镜像但定义独立——统计口径是白名单，搜索内容词判定是黑名单。
- **统计范围（scope）**：`library`（整个曲库）/ `playlist`（当前播放队列歌曲集合）。

## 2026-10-24 修订：三范围、双指标与只读 worker

- 统计范围新增 `media`（界面文案「当前歌曲」，身份取 `currentMediaSongId`，音频优先、视频兜底）；
  `library` / `playlist` 语义不变。`media` 不是 `/api/song-stats`（后者仍是单曲文件属性端点）。
- 每条结果同时给出 `songCount`（包含该词典形的去重 song_id 数）与 `tokenCount`（token 出现次数）；
  汇总增加 `totalSongs`。`count` 只作为旧客户端兼容别名保留，renderer 只读 `tokenCount`。
- 默认排序：`library` / `playlist` 按 `songCount` 降序、`tokenCount` 降序、词形升序；
  `media` 按 `tokenCount` 降序。调用方可显式切换 `sort=songCount|tokenCount`。
- 全库同步 SQLite 聚合不再由主进程执行：新增独立只读 `wordStatsWorker`（短生命周期、可取消、
  单在途请求），主进程只做传输转发。它**不**加入索引族互斥、不取索引库写锁；统计连接仍经
  `main/services/indexDb.ts` 的唯一连接入口，并禁止在 worker 内跑 schema 写迁移。
- renderer 缓存签名扩展为 `scope|pos|sort|songIds|mediaSongId`，同时保留曲库 revision；
  当前媒体切换只清 `media` 缓存并清屏重取，播放队列变化只清 `playlist` 缓存。
- 统计端点按页返回：首屏 `limit=200`，后续以 `offset` 追加；全量聚合与排序仍在 worker 内完成，
  但不再把 2.6 万条结果一次性送过线程边界。`hasMore` 与 `offset` 只服务分页，不改变总数语义。
- `playlist` 的 `songIds` 是运行时队列快照，长度可达十几万字符（实测 168,956）。它必须走
  `POST /api/word-stats` 的 JSON 请求体，不得拼进 GET query —— 超长请求行会被浏览器/HTTP 层
  直接断开并表现成 `Failed to fetch`。`library` / `media` 的小参数仍可用 GET。

## 2026-11-20 修订：物化查询、首字/单次筛选与 POST-only（ADR-0071）

- 本 ADR 决策 6 的「46 万行实时聚合 < 200ms，故不建索引、不物化统计表」前提已失效：当前真实库
  932,453 条 token，每页全量聚合约 1.6–2.0s。现改为三张派生表
  （`word_stats_by_song` / `word_stats_library` / `word_stats_totals`）+ `word_stats_meta`，
  由索引族在 token 变更后重建；统计读路径不再对 `lyric_tokens` 做全库聚合。
- 统计口径不变：实词默认、`base_form` 聚合、众数读音/词性、播放队列范围、点击交互均保持。
- 新增 `initial`（日语读音首字 / 英语词典形首字母）与 `singleOnly`（`tokenCount = 1`）查询参数；
  响应新增 `matchedWords`（全部筛选后的词数，用于分页）；`totalWords` 仍是占比分母词数，
  忽略 `singleOnly`。
- `count` 兼容别名删除。端点收敛为 **POST-only**；`library` / `media` 也走 JSON 请求体。
- 统计 worker 改为长驻只读、单在途 + 单排队、dbPath 变化重开；不再每请求新建 worker。
- 旧库不做回填/双读兼容；派生表缺失时端点返回 `not_ready`，界面提示重建索引。

## 2026-11-20 补充：统计词语言归属

`lyric_tokens.lang` 是**行路由语种**，不等于某个词条的可统计语言。含假名的混排行仍整行交给
日语分析器，因此行内的 `ADAMAS` / `I` / `LOVE` 可能带着 `lang='ja'` 和日文词性入库。

- 词频统计在构建 `word_stats_*` 前统一应用 `@okashi/core` 的
  `isWordStatsWordForLanguage(lang, base_form)`：
  - `ja` 只收含假名/汉字的词形；纯数字保留；纯拉丁、谚文等排除；含日文+拉丁的混排词保留。
  - `en` 只收含拉丁字母且不含假名/汉字/谚文的词形；纯数字排除。
- 这是**统计 cohort 规则**，不改变 `isLyricToken`、`lyric_tokens.lang`、搜索召回或词卡语言。
  日文歌里的拉丁词暂时不会因此出现在英语榜；英语榜仍是路由到 `en` 的行。
- `WORD_STATS_SCHEMA_VERSION` 升至 `2`。旧 v1 派生表返回 `not_ready`，必须重建
  `word_stats_*`；标题行修复还需要一次全量 `rebuild`，因为它要重新解析 LRC。

## 2026-11-20 后续修订：Token.lang 改为词元语言

ADR-0072 将 `Token.lang` 从行路由语种改为 token 自身语言；因此本文件上面“`lyric_tokens.lang`
是行路由语种”的描述只适用于该修订前。新口径下日文混排行里的英文词会以 `lang='en'`
进入英语榜；日语榜仍由 `isWordStatsWordForLanguage` 防御，不依赖行路由假设。
