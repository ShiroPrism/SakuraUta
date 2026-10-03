# 在线歌单与远程曲目：歌词本地化入搜索、动态直链在线播放、音频缓存

## Goal

把「在线」升级为一等公民（ADR-0042，反转 ADR-0041 的相关留白）：在线歌单以**持久镜像**形态接入（两种模式：仅保存在线 / 下载全部到本地），远程歌词**本地持久化并进入现有搜索 / 分词 / 词频 / 五十音体系**；点击搜索命中里的在线曲目时**动态解析播放直链**，走现有全局播放器在线播放；音频缓存与歌词生命周期**完全分离**，缓存绝不是曲库。此后用户还可把曲目**下载为正式本地歌曲**，经 indexer 进入本地学习链路。

核心闭环（ADR-0042）：

```
在线歌单导入 → 歌曲 metadata → 歌词本地化（remote_tracks.lyric_lrc）→ 投影进 song_lyrics/lyric_tokens
→ 本地歌词搜索命中在线歌曲 → 点击 → 动态解析 playback URL → /api/remote-audio 代理 → 全局播放器在线播放
→（批 2）后台音频缓存 →（批 2）下载为正式本地歌曲 → indexer → 本地链路
```

## Requirements

### 批 1（本次交付）

- **R1 双模式导入**：`ImportView` 增模式单选「仅保存在线 / 下载全部到本地」；两种模式都先落在线歌单记录（provider + externalPlaylistId + name + cover + description + lastSyncedAt + 曲目与顺序）；同一歌单重复导入 = 同步语义（批 1 按 Q11 规则执行，按钮文案「重新导入」）。在线模式**无歌词曲目仍进目录**（UI 显式「歌词 ✗」）。
- **R2 数据模型**：索引库新增用户数据表 `remote_playlists` / `remote_tracks` / `remote_playlist_tracks`（rebuild 不触碰）；`song_lyrics` / `lyric_tokens` 中 `remote:<provider>:<externalId>` 行为**投影**（派生），rebuild 后由 `reproject` 任务幂等重建；`song_state` 与 `/api/songs` 保持纯本地语义。
- **R3 歌词本地化**：`remote_tracks.lyric_lrc` 为权威副本（平台歌词 + tlyric 同时间戳合并的 LRC）；投影走既有两阶段入库路径（兜底 token 立即可搜 → `enrich` 换真 token）；仅收**时间轴歌词**，纯文本按「✗（无时间轴）」明示；同步歌词只补缺不覆盖。
- **R4 搜索一体化**：远程歌词进 `song_lyrics` 后，搜索 / 命中上下文 / 词频统计 / 五十音 / 分词面板**零改动可用**；`GroupedSearchResult` 增 `displayTitle` / `displayArtist` / `origin`，主进程解析远程展示元数据；renderer（卡片 / 队列 / 底栏 / 面板标题）不得把 `remote:` id 当标题渲染。远程行在搜索与歌单详情带「在线」来源标记；语料变更推进曲库版本。
- **R5 在线播放**：`getSongAudioUrl` 单点分流 `remote:` → `/api/remote-audio?songId=…`；main 代理动态解析播放直链（**进程内 TTL 缓存 + 单飞去重**；URL 不持久化）、上游 Range 直通 200/206、上游失效重解析一次、仍失败**显式 502**；全局播放 / 单句试听 / 五十音试听共用该路径，不建第二播放器或队列。
- **R6 封面**：`/api/cover-file` 增 `remote:` 分支（按 `pic_id` 运行时解析 + 内存短缓存）与 `?playlistId=` 分支（歌单封面）；renderer 保持唯一拼接规则、不直连外部图片 URL。
- **R7 任务模型**：索引族新增 `import-online`（worker 内直调 music-import；逐曲落库、取消保留已落进度、重跑=续传）与 `reproject`（rebuild 收尾链，先于 enrich）；`import-online` 完成后触发 enrich；`/api/import/*` 四端点复用（`start` 带 mode），运行中预览/启动 409 不变。
- **R8 歌单视图**：新顶层视图「歌单」（侧栏第 9 项）；列表页 + 详情页（`/playlists?id=` 查询参数路由）；详情展示封面、名称、「平台 · 上次同步」、曲目列表（标题 / 歌手 / 歌词状态 / 音频状态：本地 · 在线 · —）；本地歌单 tab 本期留白（不做）。
- **R9 门禁与边界**：`@meting/core` 仍只在 `providers/meting.ts`；renderer 零外部平台域名；所有索引库写入在 worker / 写锁协议内；不新增 IPC；媒体字节例外清单不扩（remote-audio 属既有 audioUrl 规则的分流）。

### 批 2（后续交付）

- **R10 音频缓存**：`data/cache/remote-audio/`；稳定 key（sha1(songId)）、in-flight 去重、并发 2、`.part` → rename 原子完成、启动清孤儿、有效性校验、2 GB 上限 LRU 淘汰、pin 保护在播/队列曲目、hit/miss/抓取中状态暴露（详情页「缓存」列）。封面缓存独立 `data/cache/covers/`。
- **R11 同步**：歌单详情「同步」按钮（手动）；更新元数据 / 成员 / 顺序 / 曲目元数据；歌词只补缺；移除曲目退出语料（缓存转可淘汰，已下载文件不动）；空壳 `remote_tracks` 清理。
- **R12 下载为本地**：单曲下载 + 整单下载；产物 = ADR-0041 落盘形态（音频 + `.lrc`），完成后建立 `local_song_id` 关联、**投影退役**（避免双身份）、触发增量索引；在线歌单记录与四状态共存（本地歌词 / 在线可播 / 有缓存 / 已下载）。

## 非目标（Out of Scope）

- 本地歌单（用户自建）真实化；无时间轴歌词入库；播放直链/封面解析结果的磁盘持久化；多 provider 登录、VIP、音质选择；缓存设置页（上限为常量）；多平台歌单输入（批 1 仍仅网易云）。

## Acceptance Criteria

- [ ] AC1 在线模式导入一张真实歌单（≤ 2 首做小样本亦可）：`remote_*` 三表落库、歌词逐曲投影、无网络时重跑不乱；无歌词曲目以「✗」留在目录。
- [ ] AC2 用日语词搜索命中在线曲目的歌词：命中上下文可打开、注音/罗马音/分词可用；结果卡片与队列显示**真实标题**且带「在线」标记（无 `remote:` 原文泄漏）。
- [ ] AC3 点击在线命中 → 全局播放器出声（`/api/remote-audio` 200/206，Range 可 seek）；单句试听同源可用；上游直链失效时重解析一次，失败显式报错（无静默假死）。
- [ ] AC4 rebuild 后远程投影自动重建（rebuild 收尾 `reproject` → `enrich` 链），搜索仍命中在线曲目；`remote_*` 表在 rebuild 前后逐行不变。
- [ ] AC5 封面：在线曲目详情与歌单封面经 `/api/cover-file` 正常显示（批 1 直通）；本地曲目封面行为零回归。
- [ ] AC6 导入口两模式并存：下载模式仍走 ADR-0041 落盘链路（回归：无歌词不落盘、重复导入跳过）；在线模式不产生任何音频文件。
- [ ] AC7 `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:renderer`、`pnpm check:app-shell`（含 9 视图三方同源 + 实机）全绿；renderer 无外部平台域名。
- [ ] AC8 批 2：缓存 hit/miss 状态与 LRU/上限/孤儿清理按设计生效；同步按钮语义正确；下载为本地后投影退役、本地曲目可入库搜索；四状态共存可见。

## 约束

- 严格遵守 ADR-0038 四条边界与 ADR-0042 决策；`packages/*` Node 可独立导入与单测；不引入无 ADR 依据的抽象（无 JobRegistry / EventBus / 通用分层）。
- 校验类用例一律用临时夹具目录 / 临时库；不得拿真实曲库根当「应当失败」的输入。
- 逆向接口腐烂视为常态：任何失败必须显式上报（ADR-0011），不得静默降级。
- 变更历史：`docs/adr/0042-online-playlist-and-remote-tracks.md`（含对 ADR-0041 的反转说明）；行为变化写入 `change-log/0.41.0.md`。