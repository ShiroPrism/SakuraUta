# LRC 绑定 YouTube 音源播放与缓存（PRD）

## Goal

允许用户在本地 `.lrc` 文件中声明 YouTube / YouTube Music 音源，使没有配对本地音频文件的 `.lrc` 也能作为**外链音源曲目（Linked-Source Track）**独立入库，完整接入 SakuraUta 的搜索、注音、分词、词典、词频、曲库目录树、源文件时间轴编辑与歌词语法 Sidecar 闭环，并在播放时通过纯 JS InnerTube + Electron 隐藏沙箱 PO Token 在线取流并复用现有可淘汰播放缓存（不提供永久下载，严格遵守 ADR-0050）。

## Confirmed Facts & Architecture Anchors

- **LRC 解析与时间轴编辑**：
  - `packages/lyric-parser/src/lrc.ts` 当前只解析 `[mm:ss.xxx]` 行；元数据标签解析仅存在于 `apps/desktop/src/main/services/fileResolver.ts:400-411`（`METADATA_REGEX`）。
  - `packages/lyric-parser/src/lrc-timeline-editor.ts` 已实现字节级时间轴编辑（ADR-0069），只改时间戳 token、保留所有其他字节（包括元数据标签）。
- **扫描与 `song_state` 模型**：
  - `packages/indexer/src/scanner.ts:660-691`（`walkAndPairCandidates`）与 `788-823`（`scanLibrary`）当前仅接受存在配对音频文件的 `.lrc`。
  - `packages/indexer/src/index.ts:1829-1850` 中 `song_state` 已含 `media_kind`、`source_id` 等列，且 `media_path NOT NULL`、`isSongChanged`（L338）对比 `mediaPath`，`backfillDurations`（L1463-1489）对本地音频调用 `parseFile(row.media_path)`。
  - `apps/desktop/src/main/services/grammarSidecar.ts` 与 `lyricsTimelineFileEditor.ts` 以本地 `.lrc` 路径（`!isRemoteSongId && !isVideoSongId`）为准，天然兼容归入 `song_state` 的外链音源曲目。
- **播放、缓存与 Anki**：
  - `apps/desktop/src/renderer/utils/audioUrl.ts` 为全局播放与单句试听单点分流（非 `remote:` 走 `/api/audio-file?songId=...`）。
  - `apps/desktop/src/main/handlers/mediaHandlers.ts:40-102`、L543-618 分别处理 `/api/audio-file` 与 `/api/song-stats`。
  - `apps/desktop/src/main/services/remoteAudioCacheService.ts` 提供 `data/cache/remote-audio/`（2 GB LRU、80 MB 单文件上限、pin 保护、启动清理）与 `data/cache/covers/`（90 天过期）。
  - `apps/desktop/src/main/handlers/ankiHandlers.ts:168-174` 通过 `resolveAudioPath` 获取音频文件供 Anki 切音。
- **协议与领域约束**：
  - 禁止复制 `folia-major`（AGPL-3.0）代码；采用 MIT 上游库 `youtubei.js` + `bgutils-js` + `googlevideo` 干净实现。
  - 领域术语已沉淀至 `CONTEXT.md`，架构决策已沉淀至 `docs/adr/0077-lrc-external-youtube-source.md`。

## Requirements

### R1. LRC 音源声明解析（`@okashi/lyric-parser` + `@okashi/core`）
- **R1.1**：在 `@okashi/lyric-parser` 中提供单一权威的 LRC 外链音源解析函数，大小写不敏感识别 `[yt:<value>]`（规范键）与 `[youtube:<value>]`（兼容别名）。
- **R1.2**：支持并归一化提取 11 位合法 YouTube Video ID（`[A-Za-z0-9_-]{11}`），兼容以下输入形态，并剥离 `&list=` / `&t=` / `&si=` 等无关查询参数：
  - `https://www.youtube.com/watch?v=<id>` / `youtube.com/watch?v=<id>`
  - `https://youtu.be/<id>`
  - `https://music.youtube.com/watch?v=<id>`
  - `https://www.youtube.com/shorts/<id>`
  - 裸 11 位 Video ID（如 `[yt:dQw4w9WgXcQ]`）
- **R1.3**：同一 `.lrc` 含多条声明时取第一条合法值；所有声明均非法时返回无有效音源，并由调用方记录警告日志。
- **R1.4**：在 `@okashi/core` 中定义外链音源的单一跨进程常量与解析助手（`YOUTUBE_EXTERNAL_SOURCE_ID = 'external:youtube'`、`formatYoutubeMediaRef` / `parseYoutubeMediaRef` / `isExternalAudioSourceId`），禁止在 indexer / desktop 中各写一份字符串拼接或前缀判断。

### R2. 扫描与入库（`@okashi/indexer`）
- **R2.1**：扫描仅遍历配置的 `lyricsDirs`（未单设时默认等同 `audioDirs`）。
- **R2.2**：**本地音频绝对优先**——若同一 `baseKey` 存在本地音频文件，按原有本地歌曲配对入库，忽略 `.lrc` 内的 YouTube 标签。
- **R2.3**：若同一 `baseKey` 无本地音频文件，读取 `.lrc` 检测是否存在合法 YouTube 音源声明：
  - 存在合法声明：作为外链音源曲目入库（`songId` 沿用基于歌词根的相对路径规则、`mediaKind = 'audio'`、`sourceId = 'external:youtube'`、`mediaPath = 'youtube:<videoId>'`、`fileSizeBytes = 0`、`mediaMtimeMs = textMtimeMs`）。
  - 无声明或声明非法：仍视为普通孤儿歌词不入库（声明非法时输出 warn 日志）。
- **R2.4**：增量索引检测变更——修改 `.lrc` 内容或修改其中的 Video ID（导致 `textMtimeMs` 或 `mediaPath` 变化）必须触发增量重索引；后续补齐同名本地音频文件时，自动转为普通本地音频条目（同一 `songId` 覆盖更新，不产生重复条目）。
- **R2.5**：删除豁免与时长回填保护——外链音源曲目的不可用判定只看 `textPath` 所在歌词根，不拿 `mediaPath` 去比对目录；`backfillDurations` 显式跳过 `source_id IS NOT NULL` 的条目，扫描与后台链全程零联网。

### R3. YouTube 纯 JS 取流与 Electron 沙箱 PO Token（`apps/desktop` Main）
- **R3.1**：使用 MIT 协议上游包 `youtubei.js`、`bgutils-js`、`googlevideo` 在主进程构建独立的 YouTube 音频解析服务，零外部 `yt-dlp` / Deno 依赖。
- **R3.2**：在 Electron 主进程懒创建受控隐藏沙箱窗口（`nodeIntegration: false`、`contextIsolation: true`、`sandbox: true`、`backgroundThrottling: false`、独立内存 partition 且拦截网络阻止外联、拒绝所有权限，应用退出时释放），用于执行 BotGuard 脚本生成 PO Token 及承接 `youtubei.js` 的 `Platform.shim.eval`。
- **R3.3**：首期为免登录访客模式；自动选择最高可用非会员原声纯音频轨（优先 Opus `itag 251`，兜底 AAC `itag 140` / 其他最高可用纯音频，排除配音/非原声轨）；分段/流式拉取绕开单次大文件限速。
- **R3.4**：网络请求自动继承系统代理（通过 Electron `net.fetch` / session 系统代理，并兼容 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量）。
- **R3.5**：失败显式（ADR-0011）——遭遇 `LOGIN_REQUIRED` / Bot 校验、地区不可播、视频不可用、网络超时或浏览器联调模式无 Electron 沙箱时，返回清晰的结构化 HTTP 状态与中文错误提示，绝不静默卡死或空播。

### R4. 统一播放、可淘汰播放缓存与封面/时长/Anki 联动
- **R4.1**：Renderer 播放 URL 保持 `/api/audio-file?songId=...` 单点不变；主进程将 `resolveAudioPath` 扩展为 `resolveAudioSource`（区分 `{ kind: 'local', path }` 与 `{ kind: 'youtube', videoId, textPath }`），全局播放、单句试听、队列、TTS 互斥与音量全部无缝生效。
- **R4.2**：复用 `remoteAudioCacheService` 的 `data/cache/remote-audio/`（2 GB LRU、80 MB 上限、`.part` 原子提交、pin 保护、不可导出、不被扫描），缓存键绑定 `${songId}::yt:${videoId}`。缓存命中直接本地 Range 流式返回；未命中时流式响应播放并触发后台缓存（或分段写入缓存并支持 Range/seek）。
- **R4.3**：启动清理（`runMaintenance`）将当前 `song_state` 中全部活跃外链曲目的 `${songId}::yt:${videoId}` 纳入已知集合；删除 `.lrc` 或修改 Video ID 后，旧直链立即失效，旧缓存文件由启动清理 / LRU 自动回收。
- **R4.4**：封面解析——先查找 `.lrc` 同目录本地封面；缺省时拉取 YouTube 缩略图并复用 `data/cache/covers/` 缓存。
- **R4.5**：时长与文件统计——`/api/song-stats` 对外链曲目不再 `stat(mediaPath)`，返回 DB 中已记录的 `duration_sec`（无则 0）、`fileSize: 0` 与 `.lrc` 的 `modifiedAt`；前端 `<audio>` 加载出真实时长后继续走现有 `/api/song-duration` 自动回写 DB。
- **R4.6**：学习能力全保留——外链音源曲目完整支持源文件时间轴编辑（ADR-0069，保存时保留 `[yt:...]` 标签字节不变）与歌词语法 Sidecar（ADR-0051/0073）。
- **R4.7**：Anki 制卡切音——命中播放缓存时直接传入缓存音频文件切音；未命中缓存时降级跳过原曲音频切片（保留词义/例句/TTS 正常制卡）并返回明确提示，不在制卡时联网下载整首歌。

### R5. 展示标识与元数据
- **R5.1**：曲目标题沿用本地文件名 / `songId` 规则，不联网抓 YouTube 视频标题覆写；`/api/lyrics-metadata` 正常展示 `yt` / `youtube` 标签（标签中文名「YouTube 音源」）。
- **R5.2**：`/api/songs` 与搜索分组结果（`GroupedSearchResult`）携带 `audioSource: 'local' | 'youtube'`（远程歌单曲目仍由 `origin: 'remote'` 区分）；曲库列表、搜索歌曲卡片与播放面展示低调的 `YT` 来源标识。

## Acceptance Criteria

- [x] **AC1（纯 LRC 独立入库与搜索）**：在歌词目录放入无配对本地音频、含 `[yt:https://www.youtube.com/watch?v=<id>]`（或 `youtu.be` / `music.youtube.com` / `shorts` / 裸 ID / `[youtube:...]`）的 `.lrc` 文件，触发增量索引或全量重建后，曲库列表、曲库目录树、词汇搜索与原文搜索均可命中该曲；无标签或仅含非法 `[yt:bad]` 的孤立 `.lrc` 不入库且记录 warn（已通过包单测、集成单测与临时夹具实测验证）。
- [x] **AC2（本地音频优先与切换）**：同一目录同时存在同名 `.mp3` 与带 `[yt:...]` 的 `.lrc` 时，入库为普通本地歌曲并播放本地音频；移除 `.mp3` 并增量索引后切换为外链音源曲目；补回 `.mp3` 后切回本地歌曲，不产生双份记录（已通过 `external-youtube.test.ts` 与 Electron E2E 夹具实测验证）。
- [x] **AC3（纯 JS 沙箱播放在线取流与缓存）**：Electron 主进程经隐藏沙箱生成 PO Token 并拉取纯音频流（实测 `/api/audio-file` `Range: bytes=0-65535` 返回 live `206 audio/webm` 65,536 bytes、后台启动 `data/cache/remote-audio/*.bin.part` 写入、用户夹具目录零音频文件；缓存落盘后二次 206 Range 回放与孤儿清理已由 `external-youtube-handlers.test.mjs` 验证；桌面 GUI 点击播放与 `check:packaged-desktop` 待关闭 3001 dev 实例后手工/打包核验）。
- [x] **AC4（缓存失效与错误显式）**：修改 `.lrc` 中的 Video ID 并增量索引后更新 `media_path` 与缓存键；删除 `.lrc` 后 `runMaintenance` 清理孤儿缓存；上游 `LOGIN_REQUIRED` (403) / `UNPLAYABLE` (404) / `sandbox_unavailable` (503) / 超时 (502) 返回结构化 JSON 错误（已由单测与 HTTP 端点测试验证）。
- [x] **AC5（学习与辅助闭环）**：外链音源曲目完整支持源文件时间轴编辑（保存与撤销均原样保留 `[yt:...]`）、同目录语法 Sidecar v2 推导、无本地封面时 `/api/cover-file` live 200 返回 YouTube 缩略图、`/api/song-stats` 兼容外链无音频与 `duration_sec`、Anki 制卡有缓存可切音且未缓存附带非阻断提示（已由单测与 Electron E2E 验证）。
- [x] **AC6（UI 标识与质量门禁）**：曲库列表、搜索卡片、播放队列与全屏标题栏接入 `AudioSourceBadge`（`YT`）；`pnpm check`（lint / format / typecheck / architecture / app-icons / agents-budget）、`pnpm test`、`pnpm check:renderer`（643/643）、`pnpm check:search-recall`、`pnpm check:library-roots`、`pnpm check:lyrics-grammar` 与 `pnpm --filter @okashi/desktop build` 全部通过（`pnpm check:packaged-desktop` 因 3001 端口正由运行中的 dev 实例 PID 13504 占用而阻塞，未强制关闭用户进程）。

## Out of Scope

- 不接入 Spotify / Apple Music / QQ 音乐 / 酷狗等其他平台。
- 首期不实现可选 YouTube 账号登录 / Cookie 兜底（留作后续独立任务）。
- 首期不提供桌面端写入或修改 `.lrc` 中 `[yt:...]` 标签的 UI 表单。
- 不支持播放 YouTube MV 视频画面，不新增音质切换与手动代理地址设置项。
- 不提供永久下载音频落进用户曲库目录的能力（ADR-0050）。
