# Design: LRC 绑定 YouTube 音源播放与缓存

关联文档：[prd.md](./prd.md) · [ADR-0077](../../../docs/adr/0077-lrc-external-youtube-source.md) · [CONTEXT.md](../../../CONTEXT.md)

## 1. 架构与边界遵守（ADR-0038 / ADR-0050）

1. **包依赖边界**：
   - `@okashi/core`：唯一跨进程真相，存放外链音源常量与解析函数（`YOUTUBE_EXTERNAL_SOURCE_ID`、`formatYoutubeMediaRef`、`parseYoutubeMediaRef`、`isExternalAudioSourceId`、`isYoutubeMediaRef`）。不依赖 Electron / UI。
   - `@okashi/lyric-parser`：纯 Node 函数 `extractLrcMediaSource(content: string)`，从 `.lrc` 头部/全文元数据标签提取并归一化 YouTube Video ID。不依赖 Electron / 网络。
   - `@okashi/indexer`：在 `scanner.ts` 识别带有效 YouTube 音源声明的孤立 `.lrc`，在 `index.ts` 跳过外链条目的 `backfillDurations` 与媒体侧不可用判定。**扫描与索引阶段零网络 I/O**。
   - `apps/desktop`（Main）：新增独立 YouTube 沙箱取流模块（`youtubeSandbox.ts` + `youtubePlaybackService.ts`），仅在产品运行环境（Electron Main）创建受控隐藏沙箱窗口；`handlers/*` 保持纯 transport，不碰 SQLite。
2. **传输与连接边界**：
   - Renderer 不新增业务通道或第二播放器，继续经 `utils/audioUrl.ts`（`/api/audio-file?songId=...`）与 `utils/coverUrl.ts`（`/api/cover-file?songId=...`）访问媒体字节。
   - 索引库读写仍全部经 `main/services/indexDb.ts` 单一连接入口。
   - 播放缓存严格落 `data/cache/remote-audio/`（2 GB LRU、可淘汰、不可导出），不向曲库目录写入任何音频文件（ADR-0050）。

## 2. 数据模型与契约

### 2.1 LRC 标签解析契约（`packages/lyric-parser/src/lrc.ts`）

新增纯函数与类型（并由 `packages/lyric-parser/src/index.ts` 导出）：

```ts
export interface LrcExternalMediaSource {
  provider: 'youtube';
  videoId: string; // 归一化后的 11 位 ID
  rawValue: string;
  tagKey: string;
}

export interface LrcMediaSourceParseResult {
  source: LrcExternalMediaSource | null;
  invalidValues: string[]; // 供 scanner 打印 warn 日志
}

export function extractLrcMediaSource(content: string): LrcMediaSourceParseResult;
export function normalizeYoutubeVideoId(raw: string): string | null;
```

- 逐行匹配元数据标签 `/^\s*\[([A-Za-z][\w-]*):([^\]]*)\]\s*$/`（兼容 UTF-8 BOM）。
- 键名转小写，仅匹配 `yt` 与 `youtube`。
- `normalizeYoutubeVideoId(raw)`：
  1. `trim()`，若本身匹配 `/^[A-Za-z0-9_-]{11}$/` 直接返回。
  2. 尝试 `new URL(raw)`（若缺协议但以 `youtube.com/` / `www.youtube.com/` / `music.youtube.com/` / `youtu.be/` 开头则补 `https://` 再解析）。
  3. 仅允许白名单 host（`youtube.com`、`www.youtube.com`、`m.youtube.com`、`music.youtube.com`、`youtu.be`）：
     - `youtu.be/<id>` → 取首段 pathname；
     - `*/watch` → 取 `searchParams.get('v')`；
     - `*/shorts/<id>` 或 `*/embed/<id>` → 取第二段 pathname。
  4. 最终必须严格通过 `/^[A-Za-z0-9_-]{11}$/` 校验，否则判非法。
- 扫描整个 `.lrc` 的标签行，遇到第一条合法值即锁定为 `source`；若所有匹配键都非法，记录到 `invalidValues` 且 `source = null`。

### 2.2 `@okashi/core` 外链标识契约

在 `packages/core/src/index.ts`（或独立模块 `packages/core/src/external-media.ts` 再导出）：

```ts
export const YOUTUBE_EXTERNAL_SOURCE_ID = 'external:youtube' as const;
export const YOUTUBE_MEDIA_REF_PREFIX = 'youtube:' as const;
export type SongAudioSourceKind = 'local' | 'youtube';

export function isExternalAudioSourceId(sourceId: string | null | undefined): boolean;
export function formatYoutubeMediaRef(videoId: string): string; // `youtube:${videoId}`
export function parseYoutubeMediaRef(mediaPath: string | null | undefined): string | null;
```

### 2.3 `song_state` 存储表示（零破坏性迁移）

`song_state` 现有列即可完整承载，无需新建表、无需 `ALTER TABLE`：

| 列 | 普通本地音频 | 外链音源曲目（YouTube） |
| --- | --- | --- |
| `song_id` | 相对歌词根去扩展名路径 | 同左（保持同一身份；补齐本地音频时原地升级覆盖） |
| `text_path` | 本地 `.lrc` 绝对路径 | 本地 `.lrc` 绝对路径 |
| `media_path` | 本地音频绝对路径 | `youtube:<11位videoId>` |
| `media_kind` | `'audio'` | `'audio'` |
| `source_id` | `NULL` | `'external:youtube'` |
| `text_mtime_ms` | `.lrc` mtime | `.lrc` mtime |
| `media_mtime_ms` | 音频 mtime | `.lrc` mtime（与文本一致） |
| `file_size_bytes` | 音频字节数 | `0` |
| `duration_sec` | `parseFile` 回填 / 播放回写 | 初始 `0`，首次播放由 `/api/song-duration` 回写 |

**不变量**：
- 当同一 `song_id` 从外链音源升级为本地音频（或反之），`media_path` 与 `source_id` 变化触发 `isSongChanged` → 原地 `UPSERT`，曲库中绝不出现双份记录。
- `backfillDurationsUnlocked` 查询增加 `AND (s.source_id IS NULL OR s.source_id = '')`，绝不对 `youtube:<id>` 调 `parseFile`。
- `isSongUnavailable`：当 `isExternalAudioSourceId(song.sourceId)` 为真时，只检查 `textPath` 是否落在 `unavailableDirs` 内，不检查 `mediaPath`。

## 3. 扫描阶段设计（`packages/indexer/src/scanner.ts`）

在 `walkAndPairCandidates` 中处理 `usage.asLyrics` 遍历到的 `.lrc`：
1. 先查 `audioByBaseKey.get(baseKey)`：
   - **命中本地音频**：走现有本地音频配对路径（本地音频绝对优先，不读 `.lrc` 内容）。
   - **未命中本地音频**：读取 `.lrc` 文件（设安全读取上限如 4 MB；先只读文本检测外链标签，避免超大异常文件 OOM），调用 `extractLrcMediaSource(content)`：
     - `source` 存在：加入 `candidates`，置 `mediaPath = formatYoutubeMediaRef(source.videoId)`、`sourceId = YOUTUBE_EXTERNAL_SOURCE_ID`、`audioRoot = ''`（标记无本地媒体文件）。
     - `source` 为空且 `invalidValues.length > 0`：记 `[scan] 无效的 YouTube 音源声明，跳过孤儿歌词：${filePath}（${invalidValues.join(', ')}）`。
     - 其余普通孤儿 `.lrc`：保持跳过不入库。
2. 在 `scanLibrary` 中构造 `audioStatJobs` 时：
   - 对 `isExternalAudioSourceId(candidate.sourceId)` 的候选，只提交 `side: 'text'` 的 stat job，不提交 `side: 'media'` 的 stat job；拼装 `ScannedSong` 时设 `mediaMtimeMs = textStat.mtimeMs`、`fileSizeBytes = 0`。

## 4. Electron 隐藏沙箱与 YouTube 纯 JS 取流设计（`apps/desktop`）

### 4.1 依赖清单（全部 MIT，装在 `apps/desktop/package.json`）

- `youtubei.js`（`LuanRT/YouTube.js`）：InnerTube 客户端与 `/player` 响应解析。
- `bgutils-js`（`LuanRT/BgUtils`）：BotGuard 客户端逻辑与 PO Token 生成编排。
- `googlevideo`（`LuanRT/googlevideo`）：SABR / YouTube 音频流读取与分段请求封装。

> 打包注意事项：`electron-vite` main 构建为 ESM/CJS 产物，这三个包为 ESM-only，需在 `apps/desktop/electron.vite.config.ts` 确认 external / 动态 `import()` 打包兼容，并在 `pnpm --filter @okashi/desktop build` 与 `pnpm check:packaged-desktop` 实测加载。

### 4.2 隐藏沙箱窗口（`apps/desktop/src/main/services/youtubeSandbox.ts`）

- **职责**：隔离执行 Google 下发的第三方 BotGuard 脚本与 `youtubei.js` 的 `Platform.shim.eval` 播放器解密脚本，避免在主进程 Node 环境中 `eval` 不可信代码，同时提供真实 Chromium DOM/WebCrypto 给 BotGuard。
- **安全配置**：
  - 独立内存分区：`session.fromPartition('memory:okashi-youtube-sandbox', { cache: false })`。
  - 权限全拒：`setPermissionRequestHandler(() => cb(false))` + `setPermissionCheckHandler(() => false)`。
  - 网络全阻：用 `protocol.handle('https', ...)` / `webRequest.onBeforeRequest` 拦截沙箱页面的一切外网请求，仅允许加载内置极简空 HTML 页面（`about:blank` 或自定义内存空白文档），BotGuard 所需的远端脚本字节由主进程经系统代理拉取后直接以字符串注入执行。
  - `BrowserWindow({ show: false, webPreferences: { sandbox: true, nodeIntegration: false, contextIsolation: true, backgroundThrottling: false, partition: 'memory:okashi-youtube-sandbox' } })`。
- **生命周期**：
  - 懒初始化（首次播放 YouTube 外链曲目时创建），单飞防重入；窗口意外崩溃时自动清空句柄，下次调用重建。
  - 监听 `app.on('before-quit')` 主动销毁，防止进程残留。
  - 非 Electron 环境（如 `pnpm dev:desktop:browser`）检测无 `BrowserWindow` 时直接抛出明确错误 `RemoteMediaError('sandbox-unavailable', 'YouTube 音源仅支持在桌面应用内播放', 503)`。

### 4.3 网络与代理策略

- 在 Electron 主进程下，为 `youtubei.js` / `bgutils-js` / `googlevideo` 注入自定义 `fetch`：优先使用 Electron `net.fetch`（自动继承 OS 系统代理，且遵守进程内 `HTTPS_PROXY`/`HTTP_PROXY` 环境变量）。
- 单次接口解析设超时（如 20s）；响应头到达超时沿用 `remotePlaybackService.ts` 口径（15s），流传输期单段无数据 30s 判超时。

### 4.4 取流、选轨与缓冲策略（`apps/desktop/src/main/services/youtubePlaybackService.ts`）

1. **缓存 key 契约**：`youtubeCacheKey(songId, videoId) = `${songId}::yt:${videoId}``，确保同一 `songId` 改换 Video ID 后立刻隔离旧缓存。
2. **PO Token 与 InnerTube 会话**：
   - 进程内单例 `Innertube` 访客会话 + 进程内缓存 PO Token（带 TTL，例如 6 小时，过期或遇到 403 自动刷新重算一次）。
   - `Platform.shim.eval` 桥接到 `youtubeSandbox.evaluatePlayerScript(...)`。
3. **音轨选择（`pickBestYoutubeAudioFormat`）**：
   - 从自适应纯音频轨（`has_audio && !has_video`）中过滤掉配音/非原声轨（优先 `audio_track.audio_is_default` 或无 `audio_track` 标记的原声轨）。
   - 优先级：`itag 251`（Opus ~128kbps） > 其他高码率 Opus > `itag 140`（AAC ~128kbps） > 其余最高码率纯音频轨。
4. **播放与缓存协同**：
   - 收到 `/api/audio-file?songId=...` 请求且 `source.kind === 'youtube'` 时：
     1. 先查 `remoteAudioCacheService.openCachedAudio(dbPath, cacheKey, rangeHeader)`：命中则直接本地文件 Range 206/200 返回（带 `pinSong` 保护，支持毫秒级 seek 与单句循环）。
     2. 未命中时：解析音轨（进程内 TTL 10 分钟 + 同 `videoId` 单飞去重）。
        - 若音轨直链可直接分段 HTTP Range 拉取：通过主进程按 Range 代理（单段上限如 10 MiB 以规避 GoogleVideo 限速）响应 206/200，同时触发 `remoteAudioCacheService` 后台分段拉取完整音频写 `.part` → rename 提交缓存。
        - 若上游仅返回 SABR 流（经 `googlevideo` 读取）：在主进程以同 `videoId` 单飞方式将音频分段拉入临时/缓存文件（或内存渐进缓冲），边下边按 Range 应答并原子提交进 `data/cache/remote-audio/`。
        - 上游 403/404 时失效该 `videoId` 的直链/PO Token 缓存并重试一次；仍失败抛出结构化 `RemoteMediaError`（映射 502 / 403 / 404，附清晰中文提示，如“YouTube 要求验证登录（当前网络/代理 IP 可能受限）”“该 YouTube 视频不可播放或受地区限制”）。

## 5. 现有模块联动改造点

| 模块 | 改动说明 |
| --- | --- |
| `apps/desktop/src/main/services/fileResolver.ts` | 新增 `AudioSource` 联合类型与 `resolveAudioSource(dbPath, songId)`；保留 `resolveAudioPath` 仅对 `kind === 'local'` 返回真实路径（防止调用方误对 `'youtube:...'` 做 `fs.stat`）；`METADATA_LABELS` 补 `yt: 'YouTube 音源'`、`youtube: 'YouTube 音源'`；`resolveCover` 对外链曲目优先找 `textPath` 同目录图片，缺省返回 `{ kind: 'youtube-thumbnail', videoId }` 供封面端点走 `covers/` 缓存拉取。 |
| `apps/desktop/src/main/handlers/mediaHandlers.ts` | `handleAudioFileRequest` 改为吃 `resolveAudioSource`（`local` 走原磁盘流，`youtube` 走 `youtubePlaybackService.openYoutubeAudioStream`）；`handleSongStatsRequest` 支持 `kind === 'youtube'`（读 DB `duration_sec` + `.lrc` mtime，`fileSize: 0`）；`handleCoverFileRequest` 支持 `{ kind: 'youtube-thumbnail', videoId }` 经 `ensureCachedCover` 拉取 `https://i.ytimg.com/vi/<videoId>/hqdefault.jpg`（优先 `maxresdefault.jpg` 失败回退 `hqdefault.jpg`）。 |
| `apps/desktop/src/main/services/remoteAudioCacheService.ts` | 导出自定义流写入/分段下载钩子（`ensureCachedAudioWithFetcher`）供 `youtubePlaybackService` 复用现有 2 GB LRU / 并发 2 / `.part` / `pin` / 校验管线；`runMaintenance` 的 `loadKnownSongIds` 额外汇总 `song_state` 中 `source_id = 'external:youtube'` 对应的 `${songId}::yt:${videoId}` 键，自动回收改链接或删 `.lrc` 产生的旧缓存。 |
| `apps/desktop/src/main/handlers/ankiHandlers.ts` | 若 `resolveAudioSource` 为 `kind === 'youtube'`：检查 `getCachedAudio(dbPath, youtubeCacheKey(songId, videoId))`，命中则传入缓存文件路径切音；未命中则传空字符串跳过原曲音频切片，并在返回结果中附带非阻断提示（如“该 YouTube 曲目尚未缓存，已跳过原曲音频切片”）。 |
| `apps/desktop/src/main/services/songLibraryService.ts` & `packages/search` | `/api/songs` 与搜索结果投影透出 `audioSource: 'local' | 'youtube'`（基于 `song_state.source_id` 判定，无额外查询开销）；`handleLyricsMetadata` 对外链曲目维持 `editable: true`（ADR-0069 时间轴编辑保持可用）。 |
| `apps/desktop/src/renderer/` | 在 `SongListPanel`、`SongHitsCard` 与播放条/全屏标题区对 `audioSource === 'youtube'` 渲染低调 `YT` 徽标（复用现有 shadcn/ui `Badge` 或已有标签样式）；确保播放失败时明确展示后端返回的中文错误原因。 |

## 6. 兼容性、风险与回滚

- **数据库兼容性**：零表结构变更、零重建强制要求（旧库现有列即满足；新增带 `[yt:...]` 的 `.lrc` 只需触发一次增量索引）。
- **风险缓解**：
  1. `youtubei.js` / `bgutils-js` / `googlevideo` 依赖上游协议稳定 → 所有 YouTube 协议适配隔离在 `youtubeSandbox.ts` + `youtubePlaybackService.ts` 内，LRC 协议与 `song_state` 存储完全解耦，未来升级包或替换引擎零迁移成本。
  2. 机场/共享代理 IP 触发 `LOGIN_REQUIRED` → 显式报错告知原因，不静默卡死；`youtubePlaybackService` 预留 `sessionProvider?` 扩展口，便于二期平滑接入可选登录态。
  3. 打包环境 ESM 加载风险 → 实施末尾必须跑 `pnpm --filter @okashi/desktop build` 与 `pnpm check:packaged-desktop` 实机验证。
- **回滚点**：每个阶段（LRC 解析 → Indexer 扫描 → Main 取流与缓存 → UI 标识）均独立可测；若 YouTube 取流侧出现阻断问题，仅回滚 `youtubeSandbox.ts` / `youtubePlaybackService.ts` 与 `mediaHandlers` 分支即可恢复原状，不影响本地曲库与在线歌单。
