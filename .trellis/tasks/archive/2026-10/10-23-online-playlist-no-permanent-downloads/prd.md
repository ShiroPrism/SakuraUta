# 在线歌单停止永久下载与产品定位收口

## Goal

把 SakuraUta 的产品主旨重新收口为「本地日语歌词学习工具，在线歌单只负责补充可搜索、可播放的歌词语料」。在线歌单不再提供永久下载为本地媒体条目的能力；在线播放保留自动、可淘汰、不可导出的播放缓存。以新 ADR 记录该取舍，并修订与下载能力相关的旧 ADR。

## Background

### 已确认事实

- 本仓当前把「下载为本地」实现为 `download-remote` 索引族任务：把远程曲目的音频与 `.lrc` 永久写进曲库目录，写 `remote_tracks.local_song_id`，退役 `remote:` 歌词投影，并触发增量索引。入口是在线歌单详情的「下载全部」与逐曲下载按钮。
- 同一份下载能力还有隐藏的后端入口：`POST /api/remote-playlists/download`、`GET /api/remote-playlists/download-status`、`POST /api/remote-playlists/download-cancel`；renderer 的 `apiClient.ts` 也仍有 `remotePlaylistDownload` / `remoteDownloadStatus` 方法。只删 UI 不等于移除能力。
- 在线播放缓存是另一条独立链路：`data/cache/remote-audio/`，2 GB LRU、`.part` → rename、启动清理孤儿、pin 在播曲目、不可被扫描为曲库。它不写 `local_song_id`，也不产生可导出的本地媒体条目。
- 在线导入与在线播放可能经 gdstudio 取完整音源；gdstudio 的公开声明包含「严禁下载、传播或商用」。因此「永久落盘」与「仅在线播放」的暴露面不同。
- 当前产品定义仍写「本地日语歌曲检索与学习应用」；在线歌单、账号登录与在线播放已经扩大了产品面。若继续保留永久下载，产品会同时向「第三方下载器」与「在线音乐播放器」漂移。
- 本仓未发布，当前没有外部用户与存量用户数据需要兼容；不设计下载功能退役后的数据迁移、提示或自动删除流程。
- SPlayer-Next 的发布版包含下载能力，但默认 `download.enabled=false`，侧栏入口因此默认不显示；这不是「发布版没有下载」。本仓不复制其代码，AGPL-3.0 的逐行移植禁令继续有效。

### 本次要解决的问题

1. 产品主旨漂移：在线歌单的永久下载让产品看起来像第三方下载器，而不是日语歌词学习工具。
2. 风险错配：下载把临时取源变成永久本地复制；这与在线播放、自动缓存的风险性质不同。
3. 入口不彻底：即便隐藏 UI，后端下载 API 仍可被直接调用，不能算真正移除。

## Requirements

### R1. 产品定位收口

- 产品定义固定为：**本地日语歌词学习工具**；在线歌单是外部语料入口，用于把歌词、元数据与在线播放能力带入既有搜索 / 分词 / 词典 / 单句播放链路。
- 在线歌单不是独立的在线音乐平台客户端，不以「下载音乐」「离线曲库」「第三方下载器」为产品能力或营销卖点。
- 「本地曲库」与「在线歌单」并存，但本地曲库是用户自己持有并扫描的媒体；在线歌单的产物默认只保留元数据、歌词投影与可淘汰播放缓存。

### R2. 移除永久下载能力

- 移除在线歌单页的「下载全部」与逐曲下载按钮、下载进度条、下载相关确认文案与错误展示。
- 移除 renderer 的下载调用面：`apiClient.ts` 的下载方法、`useRemotePlaylists` 的下载状态 / 轮询 / 启动 / 取消逻辑，以及 `useViewBindings` / `PlaylistView` 的下载 props 与事件。
- 移除 main 的下载入口：`remoteDownloadService`、`remoteHandlers` 的下载路由、`apiServer` 的下载接线、`libraryIndexer.startRemoteDownloadTask`、worker 的 `download-remote` 分支与请求 / 摘要类型。
- `download-remote` 从索引族任务清单中移除；索引族恢复为六类：`index` / `rebuild` / `backfill-durations` / `enrich-tokens` / `import-online` / `reproject`。
- 不保留「隐藏开关」「开发者模式」「直接调用 API」等第二下载入口。若未来重新引入下载，必须重新立 ADR，而不是复活旧端点。

### R3. 保留并约束播放缓存

- 保留 `remoteAudioCacheService` 与 `/api/remote-audio` 的缓存优先 / 后台抓取行为；缓存仍为自动、可淘汰、不可导出、不可被曲库扫描的播放体验设施。
- 缓存目录、2 GB 上限、LRU、pin、启动清理、MIME / 首字节 / 大小校验、缓存状态列的行为保持不变。
- 产品文案统一使用「播放缓存」「已缓存」，不得使用「下载」「离线下载」「已下载」来描述该能力。
- 缓存不是「离线保证」：用户不能指定缓存目录、不能导出缓存文件、不能把缓存当作本地曲库；清空缓存或上游失效后，播放失败必须显式报错。

### R4. 数据与领域模型

- 不删除 `remote_tracks.local_song_id` 列，也不在本任务中做 schema 删除迁移。该列是历史 / 未来兼容字段；本任务只停止产生新值。
- 不新增第二套「下载记录」或「离线状态」；在线歌单曲目状态只保留歌词状态、在线可播状态与播放缓存状态。
- 既有 `local_song_id` 若在开发库中出现，不参与 UI 的「下载」语义；搜索与播放仍以 `remote:` 投影 / 本地条目各自既有规则为准。
- 本次不移除 `packages/music-import` 的通用 `downloadFile` 等底层能力：它是 provider / 落盘导入共用的包级原语，不等同于在线歌单的产品下载能力；但 `download-remote` 不得再调用它。

### R5. gdstudio 与在线取源边界

- 本任务不改变在线播放 / 导入的取源链，也不宣称 gdstudio 已合规。
- 永久下载移除后，gdstudio 只用于在线播放与导入期的临时取源；不得把其返回的直链用于永久落盘。
- 在 ADR 中明确记录：gdstudio 的「严禁下载」声明与在线播放 / 取源之间仍存在残余风险；这是已知限制，不是「已解决」。
- 若后续要把 gdstudio 从在线播放链路也移除，应另立 ADR，不在本任务夹带。

### R6. 文档与决策记录

- 新建 ADR，记录「在线歌单不提供永久下载；播放缓存不是下载」的决策、替代方案与否决理由。
- 修订 ADR-0042：下载不再是批 2 产品能力；索引族由七类回到六类；播放缓存与曲库分离的决策保持。
- 修订 ADR-0042 的「删除在线歌单」修订注记：其中「索引族仍为七类」必须同步改为六类，避免新旧决策互相矛盾。
- 修订 ADR-0045：删除「下载沿用 `source_channel`」与 worker cookie 传递中的下载用途；只保留在线导入与在线播放。
- 修订 ADR-0046：详情页动作只保留同步与删除，不再有「下载全部 / 逐曲下载」。
- 更新 `CONTEXT.md` 与 `docs/glossary.md`：明确「下载为本地」不再是产品能力；保留「播放缓存」「远程曲目投影」等词条；删除或改写会误导为产品下载的词条。
- 更新 `apps/desktop/AGENTS.md` 的在线歌单回归项，移除下载验收，改为验证「无下载入口 / 无下载 API / 缓存仍工作」。

### R7. 明确不做

- 不做下载功能的兼容开关、灰度、迁移向导或旧数据清理。
- 不删除播放缓存，不把缓存改成用户可管理的离线下载目录。
- 不删除在线歌单、在线播放、账号连接、同步、歌词投影、gdstudio 取源或 `packages/music-import`。
- 不在本任务中实现本地歌单、音质选择、平台扩展或 gdstudio 替换。
- 不把 SPlayer-Next 的代码、UI 或下载实现移植进本仓。

## Acceptance Criteria

- [ ] 在线歌单详情页不再出现「下载全部」、逐曲下载按钮、下载进度 / 下载失败提示；同步与删除仍可用。
- [ ] `rg` 检查 renderer 中不存在在线歌单下载调用面：`remotePlaylistDownload`、`remoteDownloadStatus`、`downloadAll`、`downloadTrack`、`onDownloadAll`、`onDownloadSong`、`isDownloadDisabled` 不再命中在线歌单链路。
- [ ] `rg` 检查 main / shared types 中不存在 `download-remote`、`RemoteDownloadStatus`、`remoteDownloadService`、`startRemoteDownloadTask`、`RemoteDownloadSummary`、`RemoteDownloadTrackPayload` 的生产引用。
- [ ] `POST /api/remote-playlists/download`、`GET /api/remote-playlists/download-status`、`POST /api/remote-playlists/download-cancel` 不再由 `apiServer` 接线；直接请求返回 404 / 未匹配路由，而不是继续执行下载。
- [ ] `IndexWorkerMode` 不再包含 `download-remote`；索引族任务清单与 glossary / AGENTS 的六类描述一致。
- [ ] 在线播放仍走 `/api/remote-audio`；首次播放触发后台缓存，详情页缓存列仍能显示「缓存中 / 已缓存」；缓存命中时仍支持 Range / seek。
- [ ] 播放缓存的 2 GB LRU、pin、启动清理、`.part` 清理与 `data/cache/remote-audio/` 目录不变；缓存不写入 `remote_tracks.local_song_id`，不进入扫描根。
- [ ] `remote_tracks.local_song_id` 列与读取代码保留，不新增 schema 删除迁移；没有新代码把该列写成新的下载状态。
- [ ] `packages/music-import` 的底层 `downloadFile` 仍存在且被落盘导入使用；`download-remote` 不再引用它。
- [ ] `pnpm check:architecture` 通过。
- [ ] `pnpm --filter @okashi/desktop build` 通过。
- [ ] `pnpm check:renderer` 通过；若删除或改写下载相关测试，测试文件与断言同步更新，不保留空壳。
- [ ] `pnpm test` 通过；`packages/indexer` 的远程投影 / 重投影 / 删除边界测试仍通过。
- [ ] 桌面端实机：启动 → 在线歌单页 → 选歌单 → 同步可用 → 无下载按钮 → 在线曲目可播放 → 首次播放后缓存列变为已缓存 → 删除歌单不删缓存与本地文件（若开发库有本地文件）。
- [ ] 桌面端实机：直接调用旧下载端点不再触发 `download-remote` 任务，索引族状态不变。
- [ ] `CONTEXT.md` / `docs/glossary.md` / ADR-0042 / ADR-0045 / ADR-0046 / 新 ADR / `apps/desktop/AGENTS.md` 与实现一致，不再把下载描述为在线歌单产品能力。

## Open Questions

- 无阻塞问题。Q1–Q8 的产品与风险边界已由用户确认；Q6 的「未发布、无存量用户」已纳入 R7，不设计迁移。
