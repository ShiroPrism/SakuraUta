# ADR-0042: 在线歌单与远程曲目——歌词本地化入搜索、动态直链播放、缓存与曲库分离

- 状态：已接受（2026-10-04）
- 相关：ADR-0041（本 ADR **有意修订**其被否决方案与决策 7，反转理由见下）· ADR-0038（四条边界 / 索引族）· ADR-0039（收口）· ADR-0011（用户数据表分层债务，本 ADR 成为兑现的强制函数）· ADR-0007（两阶段入库）· ADR-0020（词典标识入缓存键）· ADR-0027（`video:` 命名空间先例）· ADR-0030（schema 命名与收敛点）· ADR-0018（曲库版本）· ADR-0026（播放互斥，不受影响）· **ADR-0050（永久下载退出；本 ADR 的下载决策被其修订）**

## 背景

新需求把「在线」从一次性落盘升级为一等公民：

- 在线歌单**两种模式**接入：仅保存在线（不下载音频）/ 下载全部到本地；
- 在线歌词必须**本地持久化并进入现有搜索/分词/词频/五十音体系**（不新增第二套）；
- 远程曲目形态 = provider + externalId + metadata + 歌词 + 能力标记（播放/下载各自独立）；
- 播放 = 点击后**动态解析播放直链**（不持久化 URL），走现有全局播放器与播放队列（不新增第二套）；
- 音频缓存是**播放体验设施**，与「歌词持久化」生命周期完全分离，且绝不能被 indexer 当曲库扫描；
- 下载为本地后 `RemoteTrack → LocalTrack` 建立稳定关联，**四种状态可同时存在**（有本地歌词 / 在线可播 / 有缓存 / 已下载）。

对照现状（代码事实，2026-10-04 审计）：

1. 索引库只有 `song_state / song_lyrics / lyric_tokens / line_token_cache / song_subtitles` 五张表（`packages/indexer/src/index.ts:1264-1406`）；**没有**歌单、曲目、远程概念的任何承载。
2. `song_state.text_path / media_path` 是 `NOT NULL` 且语义是「磁盘文件」（L1347-1359）——远程条目**不可**硬塞进来。
3. `rebuild` 是**枚举式 DELETE**（`lyric_tokens / song_lyrics / song_state / song_subtitles`，L322-347）——新增表天然存活，但 `song_lyrics` 里的远程歌词会被一并清掉。
4. `enrichTokens` 扫 `song_lyrics` 全表、不依赖本地文件（L1125-1129）——远程行只要进了 `song_lyrics` 就能走既有两阶段入库的第二阶段。
5. 全部查询面（`searchAny` / `wordStats` / 命中上下文）只依赖 `song_lyrics + lyric_tokens`，无文件依赖；`/api/songs` 走 `song_state`（本地语义，文件夹树也吃这份数据）。
6. 播放入口是**单点**：`useAudioPlayer.playResult → getSongAudioUrl(songId)`，且全局播放 / 影子播放 / 五十音试听共用 `utils/audioUrl.ts` 的唯一拼接规则；`/api/audio-file` 已有 Range/206 实现可作模板。
7. `GroupedSearchResult` **不带标题**，renderer 从 songId 反解析（`stripMediaPrefix` / `parseSongIdFallback`）——`remote:` id 会原样漏到卡片、队列、底栏。
8. 功能导入口（0.40.0）已存在：`packages/music-import`（Meting provider 层，`@meting/core` 唯一引用点）+ `importService` + `/api/import/*` + `ImportView`（ADR-0046 后为在线歌单页的添加弹窗）；Meting `pic()` 可用、格式化曲目含 `pic_id`，可支撑独立封面资源。

**与 ADR-0041 的关系（有意反转，需记录）**：ADR-0041（2026-10-03）把「在线流播放」「混合曲库（远程条目进库）」「写 SQLite 记录导入/同步水位」「歌单同步」列为**被否决/推迟**，其支点是「导入产物 = 普通本地文件，对索引链路零 schema 改动」。本需求的产品定位升级为**在线为常态、下载为可选**，四者全部回归且必须落地。反转支点：ADR-0041 规避的「schema 污染」风险，其真正的解法是 **ADR-0011 早已识别的「派生表 / 用户数据表」分层**——本 ADR 兑现该分层，而非让远程条目寄生在 `song_state`。ADR-0041 对**下载到本地**这条路径的决策（取源/换源/歌词链/落盘形态）继续有效。

## 决策

1. **仅保存在线**：建立在线歌单 + 抓取歌词进搜索语料，不下载音频。重复导入 = 走同步语义。**在线模式下无歌词曲目仍进目录**（UI 显式「歌词 ✗」）。「下载全部到本地」曾作为第二种模式存在，已由 **ADR-0050（2026-10-23）** 退出产品面；ADR-0041 的落盘导入（landing）仍保留为独立 API，不属于在线歌单详情下载。
2. **数据分层与落位（同库）**：不建第二个数据库、不做联合搜索。索引库新增三张**用户数据表**：`remote_playlists` / `remote_tracks` / `remote_playlist_tracks`（provider、externalId、元数据、`lyric_lrc` 权威歌词文本、来源解析结果、`local_song_id` 关联、`last_synced_at` 等）。`rebuild` 的枚举式 DELETE **不触碰**它们。远程歌词在 `song_lyrics` / `lyric_tokens` 中的 `remote:` 行是**投影**（派生数据）：rebuild 清空后由收尾链中的 `reproject` 任务重建（见决策 7），投影可从 `remote_tracks.lyric_lrc` 幂等再生。`song_state` **不承载**远程行（`text_path/media_path NOT NULL` 保持不动），`/api/songs` 保持纯本地语义（文件夹树、曲库页不被污染）。
3. **songId 命名空间**：`remote:<provider>:<externalId>`（对齐 `video:` 先例；`mediaKindOfSongId` 天然归 `audio`；以 songId 为键的既有派生缓存天然不碰远程）。前缀常量与解析函数落 `@okashi/core` 单一来源（`REMOTE_SONG_ID_PREFIX` / `isRemoteSongId` / `parseRemoteSongId`），`stripMediaPrefix` 语义不动。**展示元数据由主进程解析**：`GroupedSearchResult` 增 `displayTitle` / `displayArtist` / `origin`，本地条目沿用 songId 派生（逐字不变），远程条目从 `remote_tracks` 解析；renderer 不得把 `remote:` id 当标题渲染。
4. **歌词权威副本与投影退役**：`remote_tracks.lyric_lrc`（平台歌词 + `tlyric` 按同时间戳合并后的完整 LRC 文本）是权威副本；投影走**既有两阶段入库路径**（`parseLrcWithStats` → `tokenizeFallback` → `buildRecordsFromTokens` → `upsertWithDb`，兜底 token 先可搜，`enrich` 后换真 token）。同步时歌词**只补缺不覆盖**。**历史已本地化的曲目**（`local_song_id` 非空）须保持投影退役（删除该 `remote:` songId 的 `song_lyrics` 行；`lyric_tokens` 显式同删）——同一首歌在搜索里只有本地一个身份，避免双份命中与词频翻倍；`remote_tracks` 保留并记 `local_song_id`。产品不再产生新的本地化关联（ADR-0050），但该守卫继续保留。**纯文本（无时间轴）歌词不收**：`song_lyrics.timestamp NOT NULL`，无承载形态；UI 按「歌词 ✗（无时间轴）」明示。
5. **播放路径（单点分流 + main 代理）**：renderer 的 `getSongAudioUrl` 对 `remote:` 前缀分流到 `API_BASE/api/remote-audio?songId=…`；main 端点：解析 songId → 查 `remote_tracks`（未知 404）→ 命中磁盘缓存则本地文件 Range 流式（批 2）→ 否则解析播放直链（**进程内 TTL 缓存 + 同一 songId 单飞去重**）→ 上游 Range 直通透传 200/206 → 上游失效（403/404）**重解析一次** → 仍失败显式 502（不静默）。**播放直链不持久化**；不建第二播放器/队列/传输。封面同构：`/api/cover-file` 增 `remote:` 分支（按 `pic_id` 运行时解析）与 `?playlistId=` 分支（歌单封面）。
6. **缓存与歌词分离**：音频缓存（批 2）= 独立后台抓取任务（不阻塞播放、不做播放 tee）：`data/cache/remote-audio/`、文件名 `sha1(remote:<provider>:<id>)`、`.part` → rename 原子提交、并发上限 2、in-flight 去重、启动清孤儿、MIME/首字节/大小校验、2 GB 上限 + 按最后使用 LRU 批删、pin 保护正在播放与队列中的曲目、状态（hit/miss/抓取中）经 HTTP 暴露。封面缓存独立 `data/cache/covers/`。缓存目录在扫描根之外；且即使被扫描根覆盖，无 `.lrc` 的缓存文件不满足入库配对条件（双保险）。**音频缓存不是曲库**。
7. **任务模型（索引族扩为六类）**：新增 `import-online`（worker 内直调 `@okashi/music-import`：拉歌单 → 逐曲解析取源/歌词 → 经 `@okashi/indexer` 写 `remote_*` 与投影；取消 = terminate，**已落库的逐曲进度保留**，重跑 = 续传）与 `reproject`（把 `remote_tracks.lyric_lrc` 幂等重投影进 `song_lyrics`，运行在 rebuild 收尾链中、**先于 enrich**）。`import-online` 完成后触发既有后台链的 enrich。抢先规则：`index/rebuild` 可抢先 `import-online` 与 `backfill/enrich/reproject`；`import-online` 可抢先 `backfill/enrich/reproject`；同类并发仍由调用方状态机阻止。ADR-0038 决策 1 的族清单由四条修订为六条（本 ADR 记录；worker 首次承担网络 I/O，music-import 是纯 Node 包，可接受）。**ADR-0050（2026-10-23）** 移除 `download-remote`，族清单仍为六类。

   > ⚠️ **2026-10-05 修订注记（收尾链改为状态驱动收敛，0.43.2）**：上线首日在真实库暴露竞态 —— rebuild 结束时会兑现一个待办变更（「保存并重建」前排队的文件变更），其 2s 防抖恰好落在收尾链 `reproject` 的运行窗口内；自动增量索引按本条抢先规则取消了这个 light 任务，而链在「被取消」时整体中止、增量索引自己的链不带 reproject ⇒ 远程投影永久缺失（无启动自愈）。**「抢占者自带新链」的不变式对 reproject 不成立**。修订四点：① `reproject` 改为**收敛式**（只补「有歌词、未下载为本地、缺投影」的曲目，无缺空转），**每条收尾链**（index / rebuild / import）都先于 enrich 跑它 —— 任何链都能补缺，抢占只损失一次空转；② 新增**启动收敛**：应用启动即排一次「重投影 + enrich」链（不跑 backfill），兜住关软件 / 崩溃中断的窗口；③ 投影写路径补**退役守卫**（`local_song_id IS NOT NULL` 的已下载曲目不得复投影 —— 旧实现会让 rebuild 后的重投影把退役投影复活成双身份，与决策 4 相悖的既有缺陷）；④ 在线导入的**逐曲投影移出导入热路径**（逐曲只落 `remote_tracks`，投影由结束后的收敛链统一补；取消 / 失败但已有落库曲目同样收敛）。`/api/settings` 新增 `backgroundPhase` 观测字段（收尾链当前步 / 最近错误，失败不静默）。
8. **同步语义（批 2 完整 UI）**：仅手动触发。更新歌单元数据 + 成员与顺序 + 曲目元数据；歌词只补缺；移除的曲目退出搜索语料（其缓存文件转为可淘汰；**已下载的本地文件不受影响**）；无歌单归属且无本地链接的 `remote_tracks` 记录删除。同步只触碰 remote 表与投影，不触碰本地曲库任何行。
9. **曲库版本**：在线语料变更（导入/同步/重投影/投影退役）推进曲库版本（`emitLibraryUpdated` 新增 reason），复用既有事件 + HTTP 探测与 renderer 派生缓存失效机制。
10. **实施分批**：批 1 = 在线歌单目录 + 歌词本地化进搜索 + 动态直链在线播放 + 导入模式/歌单视图 + 远程元数据展示（无磁盘缓存、无同步按钮、无下载）；批 2 = 磁盘缓存治理 + 同步入口 + 封面磁盘缓存 + 缓存状态列。**ADR-0050（2026-10-23）** 移除「下载为本地」；批 2 不再包含该能力。schema 与模型一次设计完，避免批间返工。

## 被否决的替代方案

- **独立远程库（第二个 SQLite 文件）+ 联合搜索**：新增第二连接入口与联合查询，天然走向「第二套搜索」。否决。
- **rebuild 按 `remote:%` 前缀豁免 DELETE**：把「派生表全清」的语义打出特例，且投影损坏后无再生路径。改用「repject 幂等再生」。否决。
- **`song_state` 承载远程行（放宽 NOT NULL）**：污染 `/api/songs`、文件夹树与本地语义，`text_path/media_path` 说谎。否决。
- **renderer 直连远程 CDN URL（含封面）**：绕过 main 代理后，直链过期、缓存、失败恢复全部落进 renderer，且出现第二网络通道。否决。
- **播放 tee 写缓存（边播边写 `.part`）**：Range/seek 会打碎单文件写入，复杂度换不到收益；独立后台抓取值此方案。否决。
- **下载后保留双身份投影**：同一首歌双份搜索命中、词频翻倍。否决。
- **纯文本歌词伪造时间轴**：污染时间线、单句播放与滚动歌词语义。否决。
- **在线导入留在 main（`importService` 扩展 + `indexDb` 短写）**：索引库写路径出现第二份歌词写库实现，且与索引族的互斥要手写协调。否决（worker 第五类任务）。

## 后果

**优点**：歌词一次入搜，注音/罗马音/分词/词典/词频/五十音/Anki 全链路自动可用；播放/封面走本地端点，renderer 零新通道；缓存与曲库彻底分离，indexer 与扫描语义不被污染；「用户数据表分层」这一 ADR-0011 遗留债被本次需求强制清偿；schema 改动收敛在 `@okashi/indexer` 单处。

**代价**：worker 承担网络 I/O（新领域）；`remote:` 行的生命周期需要「投影 = 派生」纪律（历史本地化退役、rebuild 重投影、同步补缺）；本 ADR 反转 ADR-0041 的三条被否决方案，文档需要并列阅读；依赖逆向接口，失败必须显式可见（ADR-0011）。**ADR-0050（2026-10-23）** 进一步移除了永久下载能力，在线歌单只保留元数据、歌词投影、在线播放与可淘汰缓存。

**留白（明确不做，后续另立决策）**：本地歌单（用户自建）真实化；无时间轴歌词入库；播放直链与封面的磁盘持久化解析结果；多 provider 登录态/VIP；音质选择；缓存设置页（上限为常量）；远程曲目参与 Anki 以外的导出。

## 修订记录

### 2026-10-16：留白「多 provider 登录态/VIP」被 ADR-0045 **部分**兑现（仅 netease）

ADR-0045 落地「网易云账号连接」：新解析通道 `'netease-session'`（本 ADR 决策 5 的播放路径
增加第三种通道值，已存通道分支认它）；个人歌单（含 `likelist:<uid>` 合成 id）与「我喜欢的音乐」
**完全复用本 ADR 的 remote_* 三表与 import-online 管线**（零新表零迁移、无第二套歌单数据源）。
其余 provider 的登录态/ VIP 与本 ADR 其余留白项**维持不做**。决策 6（缓存与曲库分离）与
决策 8（手动同步）语义不变。

### 2026-10-18：删除在线歌单——硬删除的用户数据边界与 main 短写（0.50.0）

补齐「用户可以移除不再需要的在线歌单」：详情头部提供删除入口，确认后**硬删除**歌单行与
成员关系，不引入软删除 / `deleted_at` 过滤（项目未发布，重导入可重建；软删除会让过滤散落到
所有读路径）。删除**不是**本地音乐库删除，边界逐条固定：

1. **删除范围**：`remote_playlists` 行、该歌单的 `remote_playlist_tracks` 成员关系，以及
   **本次删除前捕获的成员中**、删后不再被任何歌单引用且 `local_song_id IS NULL` 的
   `remote_tracks` 行；这些孤儿曲目的 `song_lyrics` / `lyric_tokens` 投影同事务删除。
2. **保留范围**：仍被其他在线歌单引用的曲目与投影；已下载为本地（`local_song_id` 非空）的
   `remote_tracks` 行；落盘音频 / 歌词文件、`song_state`、本地搜索语料、播放与封面缓存。
3. **不做全局孤儿清扫**：行级助手 `deleteRemotePlaylistRow` 只对本次成员集合判定。全局
   `findOrphanRemoteSongIds` 的口径会把与本次删除无关的历史孤儿一并清掉，删除歌单不得借用。
4. **写入归属**：SQL 只在 `packages/indexer/src/remote.ts` 一份（复用既有
   `deleteLyricsForSongIds` / `deleteRemoteTrackRows`），main 的 `remotePlaylistService` 只做
   忙判定 + 短事务编排；连接经 `indexDb.openIndexWrite`，跨进程互斥经 `withIndexWriteLock`
   （mode 复用 `'remote-sync'`）。写锁被占时显式返回 423，不吞成「删除成功」。
5. **不新增 worker 任务**：删除无网络 I/O、无进度 / 取消语义，是一次短事务；索引族为六类
   （ADR-0038 决策 1 的族清单；ADR-0050 已移除 `download-remote`）。导入 / 同步 / 索引族任务运行时拒绝删除（409），
   不取消、不抢占用户任务。
6. **版本推进**：删除成功后 `emitLibraryUpdated('remote-delete')`，搜索命中 / 词频 / 五十音
   等派生缓存随曲库版本失效刷新。删除当前正在播放的曲目**不主动停播、不清队列**；管理动作
   不重置播放状态，远端 URL 失效由既有播放错误路径呈现。

### 2026-10-24：删除后的搜索页收敛（0.55.3）

删除在线歌单的后端语义（上条 1–6）不变；本次补齐 renderer 的可见状态收敛：

- **搜索页自动重跑**：`library-updated` 的 `reason === 'remote-delete'` 时，若已有非空查询，
  `useSearch.refreshAfterRemoteDelete()` 用当前查询词重新请求并整体替换结果；不写搜索历史。
- **事件订阅唯一**：仍由 `useDerivedDataRefresh` 持有唯一的 `window.okashi.onLibraryUpdated`；
  组合根只把刷新回调注入进去，`useSearch` 不注册第二个监听。
- **请求世代**：手动搜索、历史搜索与自动刷新共用请求世代号；迟到响应不得覆盖新结果，
  也不得把 `isSearching` 永久置错。
- **失败边界**：自动刷新失败保留旧结果并显示既有错误；空结果进入既有空态。
- **播放边界不变**：删除歌单仍不停播、不清队列、不切换当前曲目；正在播放的远程曲目
  若取源失败，由既有播放错误路径呈现。
- **不做滚动位置恢复**：自动刷新复用既有加载态与结果替换；精确保留 `scrollTop` 不在本任务范围。
