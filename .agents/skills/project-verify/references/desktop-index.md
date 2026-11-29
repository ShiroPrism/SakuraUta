# 索引族 / worker / 写锁 / 数据库访问

> 来源：`apps/desktop/AGENTS.md`（2026-11-02 迁出）。本文件是该域验证的事实源；后续变更同步更新本文件与 change-log，勿回写 AGENTS 正文。
- 改索引族 / worker / 任务句柄（`libraryIndexer`、`indexTaskRunner`、`workers/indexWorker`）：实机跑一次增量索引 + 一次重建，并**取消**一次重建（worker 终止、不残留 InProgress、随后可立即重启）；⚠️ 取消后**必须能立刻**再起一次重建 —— 取消 = `worker.terminate()`，worker 里 `withIndexWriteLock` 的 `finally` 不执行，锁的回收依赖 `finish()`（由 worker 的 `exit` 事件触发）里的 `forceReleaseIndexLockForOwnProcess`；`/api/settings` 的进度/状态字段名与语义**逐字不变**；打包产物（`pnpm package:desktop` / `.deploy-app`）上再跑一次增量索引。
- 改**两层闸门**（`main/index.ts` 的 `requestSingleInstanceLock` / `packages/indexer/src/writeLock.ts` 的索引库写锁；ADR-0038 决策 5 的 2026-10-03 修订注记）：判据取 **PID 与文件**（`Get-CimInstance Win32_Process -Filter "name='electron.exe'"` 数主进程、`data/okashi.sqlite.index.lock` 的存在性与其内容 `{pid,threadId,mode,startedAt,nonce}`），**不看包装进程**（事故形态就是"包装进程报了退出、主进程还活着"）。四项必回归：① 第一实例在跑时启第二实例 ⇒ 打印一行拒绝原因后退出、**零副作用**（输出里没有 API banner、没有 `DevTools listening` 行；`app.quit()` 落在此处 = 退出码 0，这是正确行为，别去"修成"非零）、第一实例 3001/9222 不断、窗口被 `second-instance` 叫到前台；② 桌面端持有锁时敲 `pnpm dev:cli -- index` ⇒ **明确拒绝** + 退出码 1 + 消息点名持有者（pid / 任务 / 起始时间 / 锁路径）；③ 重建**中途应用内退出** ⇒ electron 进程 0 且锁文件**被收回**（靠 `before-quit` 闸门 `preventDefault` 并等 `cancelIndexTasks`；只在 `will-quit` 的 `shutdown()` 里 `void` 掉它 = 实测残留）；④ 强杀/崩溃后下一个发起者按「持有者 pid 已不存在」**立即**接管（实测毫秒级，不等任何超时）。⚠️ 三条别改回去的取舍：**不要**加心跳/陈旧判定（`better-sqlite3` 是同步 API，长事务期间心跳一个都发不出去 —— 真实库副本上整表 DELETE 的同步块量到 4.29s，而原心跳是 5s；陈旧判定会把**正在干活**的持有者抢掉，方向 fail-unsafe，pid 判据只会过度拒绝=安全；代价是"活着但卡死"的持有者需人工删锁文件，拒绝消息给的就是判断依据）；**创建必须原子带内容**（同目录临时文件 + `link()`，`open('wx')` 后再写内容会留下"存在但空"的窗口 ⇒ 后人读不出即按垃圾接管 ⇒ 两个自认持有者，锁当场失效）；**不做**同进程重入、**不做** `--force` / `--multiple` 逃生门、锁冲突错误**不得**被吞成"没有变更"（与 `@okashi/search` 的 `SearchQueryError` 同一条纪律）。协议只有 `writeLock.ts` 一份实现，CLI 与桌面端都从 `@okashi/indexer` 取。
- 改数据库访问：`grep -rn "new Database" apps/desktop/src/main` 只应命中 `services/indexDb.ts`；读路径不得写库；旧库首开应能自动收敛 schema（改名迁移 + 补列）。
- 改**主线程写路径**（`songLibraryService` 的元数据补全 / 时长回写 / 元信息 miss 写回，以及今后任何 `main/**` 里对索引库的 `UPDATE`/`INSERT`/`DELETE`）：一律经 `indexDb.runIndexWrite(dbPath, mode, run, { skipWhen })`（内部走 `@okashi/indexer` 的 `withIndexWriteLock`，**try-acquire**），拿不到锁返回 `locked`/`busy`，**不得**等待、不得抛给用户；**不得**直接 `openIndexWrite` 后裸写。`openIndexWrite` 现在是 `timeout: 0`（`better-sqlite3` 默认 5000ms 会在 worker 持锁期间同步冻结整个主进程 5s——这正是 0.86.0 前增量索引期间操作卡顿的根因）。慢 I/O（读音频头、解析文件）必须在取锁**之前**完成，锁内只写、一个事务。新增写点时同步给 `IndexWriteMode` 加一个说清语义的值（拒绝消息会点名它）。回归：`apps/desktop/tests/main-thread-write-lock.test.mjs`（持锁路径必须 <100ms 返回 busy）+ 实机在增量索引期间高频请求 `/api/song-lines` 不得出现 >500ms 的响应。`triggerAutoIndexNow` 只在 `hasIndexContentChange(summary)` 时才 `initializeServices()`——零变化索引不得 terminate 正在服务请求的 NLP worker。
- 改曲库路径校验 / 设置页「保存并索引」：曲库路径错误文案**逐字不变**（音频 / 歌词 / 视频 / 字幕）；校验类用例一律用**临时夹具目录**（不得拿真实曲库根当"应当失败"的输入，见 change-log/0.37.0.md 的事故记录）。保存成功后必须走 `index()` 而非 `rebuild()`：新增根只新增该根歌曲行；删除根只删除该根歌曲行；未涉及根的 `song_lyrics` / `lyric_tokens` / `duration_sec` / `first_seen_at` 不得被重写或清零（ADR-0068）。
- 改曲库路径 / 索引状态事件（`libraryEvents`、`/api/settings/library`、`/api/settings/rebuild-status`）：设置页换库并保存 →「词频统计」「分词」等派生数据面**切到新库数据**（缓存按曲库版本失效）；增量索引期间搜索 / 播放保持可用，设置页显示「正在索引… / 已保存，等待当前任务结束后自动索引…」；索引失败在设置页显式可见（`lastIndexError`，不得复用 `watcherError`）。重建期间继续沿用"重建中"横幅与搜索锁，完成后自动更新 + 歌曲列表刷新（ADR-0018）。
- 全量重建入口只在词典页卡片底部的低强调 footer：媒体库页不得出现第二个重建按钮；词典待生效时改为顶部待重建横幅承载唯一「应用词典并重建索引」动作，footer 不重复按钮，执行前有确认弹窗。词典待生效时保存目录必须**只保存路径 + 重启 watcher + 置 pending**，不得启动 `index()`；成功重建后自动补一轮增量索引，重建失败不得补。打包产物上仍要跑一次增量、一次显式重建、一次取消重建，取消后立即再发起重建。
- 改索引/分词/召回/schema：提醒执行一次重建（日常走桌面端词典页底部的重建入口；CLI `pnpm dev:cli -- rebuild` 同源可用）。
- 改词频统计派生表 / 统计 worker（ADR-0071）：真实库重建后核对
  `word_stats_by_song` / `word_stats_library` / `word_stats_totals` / `word_stats_meta` 均存在且
  `schema_version=2`；`word_stats_meta` 缺失时 `POST /api/word-stats` 必须返回 503 `not_ready`，
  不得静默空表；重建完成后页面自动恢复。增量索引只改一首歌时，统计仍反映新 token；时长回填 /
  metadata 补全不得触发统计重建或清空派生表。**只读统计 worker** 不得取索引写锁、不得在只读连接上设
  `journal_mode`；删除类短事务后由索引族 light 任务 `word-stats` 在 worker 内取写锁重建，
  主进程不得同步调用 `rebuildWordStats`。在线歌单 / WebDAV 删除后应看到 meta 先作废、
  `word-stats` 任务完成后版本事件再让统计页恢复。
- 真实库统计口径：日语榜必须不含纯拉丁词（`ADAMAS` / `I` / `LOVE` 等），英语榜不含日/韩
  文字；LRC 首部标题/艺人行重建后应从 `song_lyrics` 消失，`titleLineCount` 只作审计。
  改标题行或 cohort 规则必须重跑一次全量 `rebuild` + 后台 enrich，不能只跑 `index`。
- 改 token 级混合语种（ADR-0072）：`line_token_cache` key 必含 `v10-mixed` 与英语 analyzer
  engine id；重建后混排日文行的拉丁 token 应是 `lang='en'`，纯日文行仍包含 ja token。
- 改 **WebDAV 连接 / 扫描根**（ADR-0067 + ADR-0062/0065）：连接与根是两层；`settings.json`
  键为 `webdavConnections`（零根连接合法），根带 `video` / `subtitle` 角色。连接元数据与凭据在
  「保存并浏览目录」测试成功后立即保存；根修改仍是「保存并索引」草稿。连接状态只表示 base URL
  可达 + 认证通过，根失败是单独明细。`song_state.source_id` / `text_source_id` 列名不变，值是
  connection id。用 `packages/indexer/tests/fixtures/webdav-server.ts` 与临时
  `OKASHI_TEST_USER_DATA_DIR` / `OKASHI_APP_ROOT` 验证：新建连接 → 测试 → 保存并浏览 → 零根
  保存；重启后从已保存连接直接浏览；`GET /api/settings` 有 `webdavConnections` 与
  `hasPassword` 但无 `password`；`settings.json` 无密码；编辑地址测试失败不保存、成功保留 id /
  根；删除连接后凭据 / 索引行 / 字幕缓存清空且曲库版本推进、歌曲列表自动刷新；重复
  `baseUrl + username` 409；远端视频 + 本地字幕、本地视频 + 远端字幕、跨连接字幕配对仍可用；
  CLI 在只有零根连接时本地索引不被阻塞。
  同时跑 `pnpm check:library-roots` 与 `pnpm check:subtitle-pairing`。
