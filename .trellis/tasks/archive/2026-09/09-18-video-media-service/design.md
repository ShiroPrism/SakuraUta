# C2 技术设计：视频媒体服务与内置播放能力

> 跨子任务已冻结部分见父 `design.md` §2.5–§2.7 / §4.5 / §4.6。本文件写本任务自己的实现设计。
> 与 `useAudioPlayer` **逐条对齐**是本文件的核心原则：视频播放器不是新玩法，而是同一套纪律的第四个执行者。

## 1. 服务端

### 1.1 路径解析

```ts
// ⚠️ 放新文件 main/services/videoResolver.ts（不塞进 fileResolver.ts）：
//    并行执行时 fileResolver.ts 归 C1 独占写（它要在那里加字幕分支），
//    把视频解析放新文件可以让两个任务的写入集完全不交。这是**被接受的轻微重复**。
export async function resolveVideoPath(dbPath: string, songId: string): Promise<string | null> {
  // SELECT audio_path FROM song_state WHERE song_id = ? AND media_kind = 'video' LIMIT 1
  //   → 命中：返回该路径（语义：视频条目下 audio_path 存视频文件，见父 design.md §2.2）
  //   → 未命中：null（音频 songId 落在这里，所以 AC2 的 404 天然成立）
}
```

- 必须带上 `media_kind='video'` 条件：这是「音频 `songId` 调视频端点 → 404」的实现手段，比事后比较扩展名更可靠。
- 按 `fileResolver.ts` 里 `readOnlyDbCache` / `lyricsPathCache`（`:151`、`:179`）的**同形写法**做只读库句柄与路径缓存，并在自己的模块里提供 `clearVideoPathCaches()`（`fileResolver.clearPathCaches()` 不会被本模块调用 —— 需要时各自清）。
- ⚠️ **`resolveAudioPath` 的 `AND media_kind <> 'video'` 由 C1 代做**（那一行在 `fileResolver.ts` 里，该文件归 C1 独占）。C2 不要动那个文件，但**验收时要确认它已被加上**：如果 C1 还没落地，视频条目会被音频路径解析命中，`<audio>` 会拿到 `.mkv`。

### 1.2 MIME

```ts
// main/services/fileResolver.ts（与 getAudioMimeType:222 并列，独立函数，不复用）
export function getVideoMimeType(filePath: string): string {
  // .mkv → 'video/x-matroska'
  // .mp4 → 'video/mp4'
  // .webm → 'video/webm'
  // 其余 → 'application/octet-stream'
}
```

不复用 `getAudioMimeType` 的理由写在父 `design.md` §2.6：它对 `.mkv` 返回 `application/octet-stream`，而 Chromium 需要一个可识别的视频 MIME 才走媒体管线。

### 1.3 端点

`main/handlers/mediaHandlers.ts` 新增两个函数，**结构照抄** `handleAudioFileRequest`（`:31`）：

```ts
export async function handleVideoPathRequest(req, res, resolveVideoPath): Promise<boolean>
export async function handleVideoFileRequest(req, res, resolveVideoPath, getVideoMimeType): Promise<boolean>
```

- 路由前缀 `/api/video-path` / `/api/video-file`；URL 参数同一套 `songId`。
- Range 解析**原样复用**那段简化正则（`/bytes=(\d*)-(\d*)/`）：实测 Chromium 只发 `bytes=0-`、`bytes=<近尾>-`、`bytes=<偏移>-` 三种，都在覆盖范围内（父 `design.md` §2.6）。本期不重写、不抽公共函数（抽出来会让 `<audio>` 那条已验证的链路也进入回归面）。
- 错误分支与既有端点一致：`404` = 找不到；`416` = Range 非法；`500` = 读流出错。响应体形状 `{ error: string }`。

注册（`main/server/apiServer.ts` 的分派链，紧挨既有 `handleAudioFileRequest` 那一行；依赖注入形状与 `main/index.ts` 里的既有注入一致）：

```
if (await handleVideoPathRequest(req, res, resolveVideoPath)) return;
if (await handleVideoFileRequest(req, res, resolveVideoPath, getVideoMimeType)) return;
```

## 2. 渲染侧单例播放器

### 2.1 为什么是「模块级单例 + 宿主注册」而不是「组件内 ref」

视频的画面必须长在面板里，但播放状态要跨宿主存活（搜索页右栏 → 全屏面板）。两种极端做法都有问题：

- 把 `<video>` 放在 `App.vue` 当隐藏元素 → 画面没地方显示，除非用 `<Teleport>` 在宿主之间搬运元素，搬运会打断播放。
- 把状态完全放在组件里（`defineProps`/`emits` 逐层传）→ 两个宿主各持一份状态，底栏与字幕列表读不到统一真相。

所以取中间方案：**状态是模块级单例**（与 `useLibraryRevision` 的模块级 `ref` 同形，符合 ADR-0022「状态下沉为 composable、不引入 Pinia」），**元素归宿主所有**，用「owner 注册」保证同一时刻只有一个元素在播。

### 2.2 模块级状态

```ts
const ownerElement   = shallowRef<HTMLVideoElement | null>(null);  // 当前 owner 的元素
// 当前视频媒体的身份：与音频侧的 currentPlayingHit 同形（songId + time），
// 好让「播放队列」与底栏用**同一套**「当前播放的命中」概念做游标重对齐。
const currentVideoHit = shallowRef<{ songId: string; time: number } | null>(null);
const currentVideoSongId = computed(() => currentVideoHit.value?.songId ?? null);
const isVideoPlaying = ref(false);
const videoCurrentTime = ref(0);
const videoDuration = ref(0);
const videoError = ref<string | null>(null);
const videoDecodeFailed = ref(false);
let videoPlayGeneration = 0;   // 不必是 ref（不被模板消费）
let pendingTarget: { songId: string; time: number } | null = null;
```

> 用 `shallowRef` 存 DOM 元素（避免 Vue 深度代理 DOM 对象）；`useShadowReading` 的 `shadowAudio` 是 `new Audio()` 不受代理影响，所以那边没这个问题，但这里必须注意。

### 2.3 宿主注册状态机

```
                attach(el)                          attach(el2)
   [无 owner] ─────────────► [owner = el] ──────────────────────► [owner = el2]
        ▲                         │                                  （先 pause el）
        │                         │ detach(el) if owner === el
        └─────────────────────────┘
```

规则：

1. `attachVideoElement(el)`：若已有 owner 且 ≠ el → 调 `pauseVideo()`（不换 owner 的源），然后 `ownerElement = el`；随后若 `pendingTarget` 存在，尝试在该元素上恢复目标（见 2.4）。
2. `detachVideoElement(el)`：只有 `el === ownerElement` 时才处理 → 停流（`removeAttribute('src')` 后再 `load()`，避免"半个请求挂住"）、`isVideoPlaying = false`、`videoCurrentTime = 0`、`ownerElement = null`；**保留** `currentVideoSongId`（父 `design.md` §2.8 的语义：全局播放器的当前媒体仍是它）。**不**清 `videoDecodeFailed`（下一个源成功时再清）。
3. 新宿主挂载时若 `currentVideoSongId` 已存在且用户没有新的播放意图（`pendingTarget === null`）：只设源、`currentTime` 恢复到 `videoCurrentTime`、**不自动 play**（R3.8）。

### 2.4 `playVideoLine` 时序（与 `useAudioPlayer.playResult` 对齐）

```
playVideoLine(songId, time):
  1. const generation = ++videoPlayGeneration           ← 同步段开始
  2. stopOtherPlayback()                                ← 互斥：必须在第一个 await 之前
  3. 乐观写入：currentVideoHit = { songId, time }; videoCurrentTime = time; videoDecodeFailed = false; videoError = null
  4. if (!ownerElement) { pendingTarget = {songId, time}; return; }   ← 宿主未挂载：登记待办，等 attach 时执行
  5. pendingTarget = null
  6. el.src = getSongVideoUrl(songId)
  7. await nextTick()                                   ← 等 Vue 把 :src 刷上元素（同 useAudioPlayer 的教训）
  8. if (isStale(generation)) return
  9. await onceLoadedMetadata(el, generation)            ← 就绪等待，内部也判 generation
  10. if (isStale(generation)) return
  11. el.currentTime = time
  12. try { await el.play() } catch (e) { if (isStale(generation) || isAbortError(e)) return;   ← 静默吞 AbortError
                                        videoError = message; 回滚乐观落点 }
  ```

四处必须判世代（第 8/10/12 步与第 9 步内部），缺任一处就会复现 ADR-0026 记的两个症状。

⚠️ 第 4 步「宿主未挂载 → 登记待办」是必须的：搜索页点命中行时，右侧视频组件可能刚开始挂载（切换组件有一帧的延迟），而 `play()` 不能等；这条待办由 `attachVideoElement` 消费。

### 2.5 与 `useAudioPlayer` 的逐条对齐表

| 纪律 | `useAudioPlayer` | `useVideoPlayer` |
| --- | --- | --- |
| 互斥调用位置 | `playResult:93`（第一个 await 前） | `playVideoLine` 第 2 步 |
| 世代号 | `playGeneration`，2 处挂起点后判 | `videoPlayGeneration`，4 处判 |
| 乐观写入 | 先写 `currentPlayingHit` + 游标，失败回滚 | 先写 `currentVideoSongId` + `videoCurrentTime`，失败回滚 |
| `nextTick` | `load()` 前必须 await | `src` 前必须 await |
| AbortError | 静默退出，不弹错误 | 同 |
| 时长回写 | `loadedmetadata` → `PUT /api/song-duration` | 同（同一个端点） |
| 元素归属 | 全局唯一样板元素 | 宿主持有 + owner 注册 |

## 3. 四路互斥接线（组合根）

```
主 <audio>        ─stopOtherPlayback→ 影子一、影子二、视频
影子一(shadow)    ─stopOtherPlayback→ 影子二、视频        （pauseMainAudio 另加"主音频"）
影子二(gojuuon)   ─stopOtherPlayback→ 影子一、视频
视频(video)       ─stopOtherPlayback→ 主音频、影子一、影子二
```

- 矩阵里每一格都要显式接线，不许「靠 A 调 B 就顺带覆盖 C」（ADR-0026 的教训是互斥必须显式、且在第一个 `await` 之前）。
- 主音频侧需要新增 `pauseMainAudio` 的对称调用（现在只有影子侧有 `pauseMainAudio`）—— 若 `useAudioPlayer` 尚无「被外部暂停」的出口，本任务补一个 `pauseExternal()`（只 `pause()` + 写状态，不复位世代号）。

## 4. `useVideoPlayer` 契约（冻结，C3 消费）

```ts
export interface UseVideoPlayer {
  // 状态（只读）
  currentVideoHit: Readonly<Ref<{ songId: string; time: number } | null>>;  // 与 currentPlayingHit 同形，供队列/底栏统一消费
  currentVideoSongId: Readonly<Ref<string | null>>;                          // 派生：currentVideoHit?.songId
  isVideoPlaying: Ref<boolean>;
  videoCurrentTime: Ref<number>;
  videoDuration: Ref<number>;
  videoError: Ref<string | null>;
  videoDecodeFailed: Ref<boolean>;

  // 宿主生命周期
  attachVideoElement: (el: HTMLVideoElement | null) => void;
  detachVideoElement: (el: HTMLVideoElement | null) => void;

  // 动作
  playVideoLine: (songId: string, time: number) => Promise<void>;
  toggleVideo: () => void;
  seekVideo: (time: number) => void;
  pauseVideo: () => void;      // 互斥用（保留目标，可恢复）
  stopVideo: () => void;       // 清源与状态（切走时用）

  // 组合根注入（与 useAudioPlayer / useShadowReading 同形）
  options: { stopOtherPlayback: () => void; resolveVideoUrl: (songId: string) => string };
}
```

`toggleVideo` / `seekVideo` 由 C3 的组件按钮与字幕行点击调用；`playVideoLine` 由搜索页与全局播放入口调用。

## 5. 不做的事 / 已知限制

- **不切音轨、不切字幕轨**（Chromium 没有 `audioTracks` API；容器内的 PGS 也不暴露为文本轨）。依赖容器 `default=1` 的音轨（本片是 FLAC，可解）。
- **不做播放速率/音量控制以外的音频处理**；倍速是否作用于视频由 C3 决定，本任务不预置。
- **不预加载相邻视频**：不引入缓冲区管理，交给浏览器默认策略（实测 Chromium 只发 3 个 Range 请求，其中一个是尾部 Cues 索引，行为健康）。
- **不做播放失败重试**：解码失败即给提示（K1）。
- 记忆点：视频播放**只在外挂字幕存在时才有意义**，但播放器本身不校验字幕是否存在（那是 C1 的入库口径的事）。

## 6. 验证方法（实机）

⚠️ 启动 dev 必须去掉 `--disable-gpu`（K8），否则硬解不可用、可能误判成「播不了」。

```bash
# 端点
curl -s -D - -o /dev/null -H "Range: bytes=0-" "http://localhost:3001/api/video-file?songId=<视频songId>"
curl -s -o /dev/null -w '%{http_code}\n' "http://localhost:3001/api/video-file?songId=<音频songId>"   # 期望 404

# 渲染侧探针（CDP evaluate）
# 1) 打点 HTMLMediaElement.prototype.play/pause 统计四路各自的调用
# 2) 读 ownerElement.currentTime / paused / error?.code
# 3) 连续调两次 playVideoLine，断言 currentVideoSongId 与 currentTime 属于第二次
```

⚠️ 量几何/样式前先读 `document.visibilityState`（窗口不可见时 Chromium 冻结样式与布局重算），必要时用 `Emulation.setFocusEmulationEnabled` + `Page.setWebLifecycleState {state:'active'}`。
