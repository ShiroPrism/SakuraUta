# Implementation Plan: LRC 绑定 YouTube 音源播放与缓存

关联文档：[prd.md](./prd.md) · [design.md](./design.md) · [ADR-0077](../../../docs/adr/0077-lrc-external-youtube-source.md)

## 执行顺序与检查清单

### 阶段 1：跨进程契约与 LRC 音源标签解析（`@okashi/core` + `@okashi/lyric-parser`）
- [x] 在 `packages/core` 新增外链音源单一常量与解析函数（`YOUTUBE_EXTERNAL_SOURCE_ID`、`YOUTUBE_MEDIA_REF_PREFIX`、`formatYoutubeMediaRef`、`parseYoutubeMediaRef`、`isExternalAudioSourceId`、`SongAudioSourceKind`、`youtubeAudioCacheKey`）并补充单测。
- [x] 在 `packages/lyric-parser/src/lrc.ts` 实现 `normalizeYoutubeVideoId` 与 `extractLrcMediaSource`（支持 `[yt:...]` / `[youtube:...]` 大小写不敏感、URL 形态与裸 11 位 ID、多标签取首个合法值、非法值收集），导出并补充完整单测。
- [x] 验证 `packages/lyric-parser/src/lrc-timeline-editor.ts` 在含 `[yt:...]` 标签的 `.lrc` 上执行整体偏移与单行编辑后，标签字节原样保留（补单测）。

### 阶段 2：扫描器与索引器支持外链音源曲目（`@okashi/indexer` + `@okashi/search`）
- [x] 更新 `packages/indexer/src/scanner.ts`：`walkAndPairCandidates` 对无本地音频的 `.lrc` 解析外链标签，本地音频绝对优先，合法标签构造外链候选，非法标签记 warn 跳过；`scanLibrary` 仅对文本侧做 stat，不 stat `youtube:<id>`。
- [x] 更新 `packages/indexer/src/index.ts`：
  - `isExemptFromRemoval` / `songStateChanged` 兼容外链音源条目；
  - `backfillDurationsUnlocked` 排除 `source_id IS NOT NULL` 条目；
  - 验证新增外链 `.lrc` → 修改 Video ID → 补本地音频 → 删本地音频 → 删 `.lrc` 全生命周期增量索引行为（补集成单测）。
- [x] 检查 `packages/search` 及主进程 `searchEngine.ts` / `searchRuntime.ts` 透出 `audioSource?: 'local' | 'youtube'`，确保不破坏既有召回与排序测试。

### 阶段 3：YouTube 纯 JS 沙箱取流与缓存复用（`apps/desktop` Main）
- [x] 在 `apps/desktop/package.json` 安装 MIT 协议依赖 `youtubei.js`、`bgutils-js`、`googlevideo`，核对 `electron.vite.config.ts` 打包配置。
- [x] 新增 `apps/desktop/src/main/services/youtubeSandbox.ts`：受控隐藏沙箱窗口（`sandbox: true`、`nodeIntegration: false`、`contextIsolation: true`、独立内存 partition、设置 `bgutils-js` 同源 `USER_AGENT`、仅用合成 `https://www.youtube.com/__okashi_sandbox__` 响应避免 opaque `null` origin 同时阻断外网、注入 `window.yt.config_`、权限全拒、退出销毁、非 Electron 显式 503）。
- [x] 新增 `apps/desktop/src/main/services/youtubePlaybackService.ts`：独立非持久化内存网络分区（`credentials: 'omit'` + 自动继承系统代理）、`bgutils-js` `getChallenge({ useYouTubeAPI: true })` 与 `Innertube` 并行初始化 + 沙箱 `Platform.shim.eval` + PO Token 无竞态 SPS 自愈刷新、优先 `YTMUSIC` 10 MiB 分片直链 + `WEB` SABR 自动回退 + `ProgressiveAudioBuffer` 渐进边下边播（避免 Windows `.part` 读写锁冲突，支持边下边拖，后台原子落盘本地 Range 缓存）、原声纯音频选轨与结构化错误码。
- [x] 扩展 `apps/desktop/src/main/services/remoteAudioCacheService.ts`：支持自定义抓取器写入 `data/cache/remote-audio/`（共享 2 GB LRU / 并发 2 / `.part` / `pin`）、加固 `openCachedAudio` Range 后缀与 416 边界校验，并在 `runMaintenance` 中纳入 `song_state` 活跃外链曲目的 `${songId}::yt:${videoId}` 孤儿清理集合。

### 阶段 4：文件解析、媒体端点、封面、Anki 与前端标识（`apps/desktop` Main + Renderer）
- [x] 更新 `apps/desktop/src/main/services/fileResolver.ts`：新增 `resolveAudioSource`（区分 `local` 与 `youtube`）与 `resolveSameStemCover`；`resolveAudioPath` 仅返回 `local` 真实路径；`METADATA_LABELS` 新增 `yt` / `youtube`；`resolveCoverSource` 对外链曲目按「同名 `.jpg/.jpeg/.png/.webp` 本地单曲封面 → `{ kind: 'youtube-thumbnail', videoId, fallbackPath }` → 目录级 `cover.*`/`folder.*` 离线回退」解析，避免扁平曲库目录内隐藏 `Folder.jpg` 误遮蔽 YouTube 单曲封面。
- [x] 更新 `apps/desktop/src/main/handlers/mediaHandlers.ts` 与 `apiServer.ts`：`/api/audio-file` 分流 `local` / `youtube`；`/api/song-stats` 兼容 `youtube`；`/api/cover-file` 经轻量 `retrieve_player: false` 会话与 `yt-album-cover:${videoId}` 单飞缓存拉取官方 600×600 方形专辑封面（优先 `WEB /next` Music 卡片 `videoAttributeViewModel`，回退 `YTMUSIC` 方形图与 `i.ytimg.com` `maxresdefault`/`sddefault`/`hqdefault`），远端不可用且存在 `fallbackPath` 时回退本地目录封面。
- [x] 更新 `apps/desktop/src/main/handlers/ankiHandlers.ts`：外链曲目命中播放缓存时复用缓存文件切音，未命中时降级跳过原曲音频切片并附非阻断提示。
- [x] 更新 `apps/desktop/src/main/services/songLibraryService.ts`、`apps/desktop/src/shared/types/`、`apps/desktop/src/renderer/`：新增 `AudioSourceBadge.vue`，在曲库列表、搜索歌曲卡片、播放队列与全屏标题栏渲染低调 `YT` 来源标识，核对错误提示展示。
- [x] 更新 `docs/glossary.md` 补充架构实现术语并新增 `change-log/0.83.0.md`。

## 实测与门禁记录

- `pnpm build`（9 包）与 `pnpm --filter @okashi/desktop build`：通过，`out/main/main.js` 与外部运行时依赖解析正常。
- `pnpm check`：`lint`（0 error）、`format:check`、`typecheck`（10/10）、`check:architecture`（12/12，0 violations / 0 exemptions）、`check:app-icons`、`check:agents-budget` 全部通过。
- 测试与业务门禁：`pnpm test`（`core` 94 / `tts` 34 / `dictionary` 16 / `lyric-parser` 70 / `music-import` 168 / `nlp` 136 / `search` 54 / `indexer` 136）、`pnpm check:renderer`（643/643，含 `anki-handler` / `youtube-playback-rules` / `external-youtube-handlers`）、`pnpm check:search-recall`（3/3）、`pnpm check:library-roots`（9/9）、`pnpm check:lyrics-grammar`（21/21）全部通过。
- Electron 实机临时夹具 E2E（临时端口 + 独立 `OKASHI_APP_ROOT` / `OKASHI_TEST_USER_DATA_DIR`，未触碰真实曲库）：验证纯 `[yt:...]` 入库、本地 `.mp3` 优先与互转、`editLyricsFile` 保留 `[yt:...]`、隐藏沙箱 `BrowserWindow` 脚本执行、`/api/songs` / `/api/song-stats` / `/api/lyrics-metadata`（200）、live `/api/cover-file`（200 `image/jpeg`, 65,324 bytes）、live `/api/audio-file` `Range: bytes=0-65535`（206 `audio/webm`, 65,536 bytes）及用户夹具目录零音频文件落盘。
- `playwright-electron` MCP 实机端到端验证（重启 `pnpm dev:desktop` 实例，对应拖动进度条卡死 + 边下边播优化）：
  - 拖动修复根因：`server_abr_streaming_url` 未解密、`ANDROID_VR` 直链 > 512 KiB 固定 `403`、`youtubeSandbox` 缺少 Chrome `USER_AGENT` 与 `window.yt.config_`、且 `GenerateIT` 原先走了 `Waa` 端点而非 `youtube.com/api/jnn/v1/GenerateIT`，叠加 `resolvedCache` 冻结旧 `poToken` 与刷新竞态误杀导致 SABR 停在 60s 或报 `Stream aborted`。
  - 拖动实机验证：从冷缓存点击播放 `粛聖!! ロリ神レクイエム`（`yt:Ci_zad39Uhw`）生成完整 `4,328,228` 字节缓存，鼠标拖动底部进度条至 `25%`、`55%`、`85%` 与 `15%` 均流畅前进（`readyState=4`、`error=null`、`/api/audio-file` 206、`/api/line-tokens` 200）。
  - 渐进边下边播实机验证：`WEB` SABR 单路优化（受服务端首包 `backoffTimeMs: 4000` 约束）冷进程冷缓存 `7.82s` / 热会话冷缓存 `5.50s`；升级为 `Create` 并行握手 + `YTMUSIC` 10 MiB 分片直链优先（`WEB` SABR 自动兜底）+ 独立 `credentials: 'omit'` 会话后，**冷进程冷缓存降至 `2.83s`**（起播时 `buffered=[[0, 10.356]]`），**热会话冷缓存降至 `0.406s`**（起播时 `buffered=[[0, 3.106]]`），立即拖动 `25% -> 55% -> 85% -> 15%` 均通过，后台 `.bin` 正常原子写入 `4,328,228` 字节。
- `pnpm check:packaged-desktop`：当前仅完成了 `pnpm --filter @okashi/desktop build` 与开发态 Electron 实机验证，尚未执行安装包打包与打包态冒烟。

## 校验与门禁命令

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm check:renderer
pnpm check:search-recall
pnpm --filter @okashi/desktop build
pnpm check:packaged-desktop
```

## 实机与手工回归重点

1. **临时夹具目录验证**（不动真实曲库根）：
   - 放一个纯 `[yt:<videoId>]` `.lrc` → 保存并索引 → 搜索命中、曲库与目录树可见、低调 `YT` 标识显示。
   - 点击整曲播放与单句试听 → 成功出声、拖动 seek 正常、`data/cache/remote-audio/` 生成缓存且用户曲库目录零音频文件；二次播放命中缓存。
   - 放同名 `.mp3` → 增量索引自动切回本地音频优先；删 `.mp3` → 切回外链曲目。
   - 改 `.lrc` 里的 Video ID → 增量索引后旧缓存失效并播新曲；删 `.lrc` 重启 → 孤儿缓存被清理。
   - 对该曲执行源文件时间轴编辑保存与撤销，确认 `[yt:...]` 原样保留；挂同目录 `.json` 语法 Sidecar v2 确认正常加载；测试有缓存/无缓存两种状态下的 Anki 制卡。
   - 断网或填不可用 Video ID，确认显式报错且播放器可恢复。

## 风险文件与回滚点

- **高风险文件**：`packages/indexer/src/scanner.ts`、`packages/indexer/src/index.ts`、`apps/desktop/src/main/services/fileResolver.ts`、`apps/desktop/src/main/handlers/mediaHandlers.ts`、`apps/desktop/src/main/services/youtubeSandbox.ts`、`apps/desktop/src/main/services/youtubePlaybackService.ts`。
- **回滚点**：阶段 1–2（纯数据/扫描层）与阶段 3–4（Electron 沙箱取流与端点）天然解耦；若阶段 3 在打包或风控实测遇阻，可保留阶段 1–2 契约或整体回退分支而不影响本地曲库与网易云在线歌单。
