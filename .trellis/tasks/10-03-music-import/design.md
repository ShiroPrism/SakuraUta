# 技术设计 — 外部歌单导入（@okashi/music-import）

对应任务 `10-03-music-import`；需求与验收见 [prd.md](./prd.md)；决策记录见 `docs/adr/0041-external-playlist-import.md`。

## 1. 总体数据流

```
renderer「导入」视图（views/ImportView.vue + composables/useImport.ts）
  │ POST /api/import/preview {url}   ← URL/ID 解析 + 歌单拉取（Meting playlist）
  │ POST /api/import/start           ← 启动单飞导入任务（复用预览缓存）
  │ GET  /api/import/status（轮询）    ← 进度 + 逐曲结果
  │ POST /api/import/cancel
  ▼
main/handlers/importHandlers.ts（纯 transport：形状校验/状态码/写响应）
  ▼
main/services/importService.ts（任务生命周期：单飞 / 取消 / 进度；完成后 scheduleAutoIndex）
  ▼
packages/music-import（Node、无 Electron、可单测）
  ├── playlist-url.ts        网易云 URL/ID → playlistId
  ├── providers/meting.ts    @meting/core 唯一引用点（typed wrapper + 形状校验）
  ├── providers/lrclib.ts    LRCLIB HTTP（UA / 429 Retry-After / syncedLyrics）
  ├── match.ts               标题/艺人归一化匹配（自旧分支移植）
  ├── lyrics.ts              平台歌词 + tlyric 同时间戳合并 → .lrc 文本
  ├── naming.ts              文件名/目录名清洗、批内去重序号
  ├── planner.ts             目标路径计算 + 已存在跳过判定
  ├── downloader.ts          fetch → `.part` → rename（并发 2、AbortController）
  └── import-runner.ts       编排：取源→换源→（下载→）歌词→提交/清理，结构化进度
  ▼
<音频根>/导入/<平台展示名> - <歌单名>/<歌手 - 标题>.<ext>
<歌词根>/<同相对路径>.lrc
  ▼
既有 watcher（2s 防抖）+ 显式 scheduleAutoIndex → indexer → 播放/歌词/分词/词典/统计全部原样可用
```

## 2. 统一模型（`src/types.ts`）

```ts
export type ImportPlatformId = 'netease' | 'tencent' | 'kuwo' | 'kugou';
export const SOURCE_FAILOVER_ORDER: readonly ImportPlatformId[] = ['kuwo', 'tencent', 'kugou'];
export const PLATFORM_LABELS: Record<ImportPlatformId, string> = {
  netease: '网易云', tencent: 'QQ音乐', kuwo: '酷我', kugou: '酷狗'
};

export interface RemoteTrack {
  platform: ImportPlatformId;      // 歌单所属平台（MVP 恒为 netease）
  id: string;                      // 平台曲目 id
  urlId?: string;                  // Meting 格式化输出里的 url_id（缺省用 id）
  lyricId?: string;                // lyric_id（缺省用 id）
  title: string;
  artists: string[];               // 展示用多艺人
  album?: string;
  durationMs?: number;             // 可选：Meting 格式化输出不含时长，MVP 预览不展示
  playable: boolean;               // 平台侧可取源标记（置灰不算错误）
  unplayableReason?: 'vip' | 'copyright' | 'paid' | 'unknown';
}

export interface RemotePlaylist {
  platform: ImportPlatformId; id: string; name: string; coverUrl?: string;
  sourceUrl?: string; tracks: RemoteTrack[];
}

export type TrackOutcome = 'imported' | 'skipped' | 'failed';
export interface TrackResult {
  track: RemoteTrack;
  outcome: TrackOutcome;
  resolvedFrom?: ImportPlatformId; // 换源命中平台（未换源不填）
  reason?: string;                 // failed 的显式原因（用户可读）
  targetPath?: string;             // imported 的音频最终路径
}

export interface ImportProgress {
  state: 'idle' | 'running' | 'done' | 'cancelled' | 'failed';
  playlist?: { platform: ImportPlatformId; id: string; name: string; trackCount: number };
  total: number; completed: number; succeeded: number; skipped: number; failed: number;
  currentTitle?: string;
  results: TrackResult[];          // 已完成曲目（含失败原因），按完成序
  startedAt: number; finishedAt: number;
  error?: string;                  // 任务级错误（如歌单拉取失败）
}

export class ImportError extends Error {
  code: 'bad_input' | 'playlist_unavailable' | 'network' | 'no_source' | 'no_lyrics'
      | 'write_failed' | 'cancelled';
}
```

`ImportProgress` 字段名与 `/api/import/status` 响应形状**逐字一致**（前端契约，实施时不得改名）。

## 3. Meting 适配（`providers/meting.ts`，唯一第三方引用点）

已核实事实（`@meting/core@1.6.1`，MIT，零运行时依赖，Node 18+，仅用全局 `fetch`/`crypto`/`url`）：
- **无 TS 类型** → 包内 `src/meting.d.ts` 本地声明最小子集；运行时对手工 `JSON.parse` 的结果做**形状校验**（手写 guard，不引 schema 库）。
- 所有方法返回 **JSON 字符串**；必须先 `format(true)` 再 `JSON.parse`。格式化输出元素：`{ id, name, artist: string[], album, pic_id, url_id, lyric_id, source }`（**无时长字段**）。
- `playlist(id)` 只接受数字/字符串 id（URL 由 `playlist-url.ts` 解析）；netease 单请求上限 1000 首。
- netease：`lyric(id)` → `{ lyric, tlyric }`；`url(id, br)` → `{ url, size, br }`（`url` 为空 = 不可取源）。
- 内置 20s 超时 + 最多 3 次重试（1s 间隔）；**无并发控制、无换源** → 本包统一收敛：平台 API 串行 + 最小间隔 250ms。
- 失败**不抛异常**（写 `this.error` / `this.status`）→ wrapper 必须显式检查并抛 `ImportError`。
- `site()` 对未知平台静默回落 netease → wrapper 用显式白名单，不依赖静默行为。

Wrapper 接口：`MetingClient { playlist(id); url(id, br?); lyric(id); search(keyword, platform); }`——输入输出均为本包的 `RemoteTrack/RemotePlaylist/LyricPayload`，外部模块不见 Meting 类型。

## 4. 换源（`match.ts` 移植 + 编排）

`match.ts` 自旧分支（listen1_back_end f91fc6b）移植，逻辑原样：

```ts
export function normalizeForMatch(text: string): string {
  return text.toLowerCase().normalize('NFKC')
    .replace(/[\s\u3000]+/g, '')
    .replace(/[!"#$%&'()*+,./:;<=>?@[\\\]^_`{|}~。，、；：！？（）【】《》「」『』・…—-]/g, '');
}
export function isTrackMatch(tTitle: string, tArtist: string, cTitle: string, cArtist: string): boolean {
  const tT = normalizeForMatch(tTitle), cT = normalizeForMatch(cTitle);
  if (!tT || !cT) return false;
  if (!(tT === cT || tT.includes(cT) || cT.includes(tT))) return false;
  const tA = normalizeForMatch(tArtist), cA = normalizeForMatch(cArtist);
  if (!tA || !cA) return true;   // 任一方缺失艺人不作硬约束
  return tA === cA || tA.includes(cA) || cA.includes(tA);
}
```

编排（`import-runner.ts`）：`resolveTrackSource(track)` → 主平台 `url()` 成功即返回；否则（`playable=false`／url 空／抛错）依次 `SOURCE_FAILOVER_ORDER`（排除原平台）`search("${title} ${artists.join(' ')}")` → 取首个 `isTrackMatch` 且 `playable` 的候选 → `url()`；命中返回 `{url, resolvedFrom}`；全失败抛 `no_source`，错误消息附各平台尝试摘要（不静默）。

## 5. 歌词链（`lyrics.ts` + `providers/lrclib.ts`）

顺序：① 原平台 `lyric()`（netease/tencent 有 `tlyric`）→ ② 换源命中平台 `lyric()`（若发生换源）→ ③ LRCLIB → 全失败 = `no_lyrics`，该曲失败。

- **tlyric 合并规则**：分别解析主 LRC 与译文 LRC 的 `[mm:ss.xx]` 时间戳；把译文行**追加**到主 LRC 中同时间戳行的后面（同一时间戳两行的展示规则已存在：含假名者为正文行、另一行为译文——`fileResolver.buildLyricsEntries`，展示层零改动）。时间戳无对应主行的译文行丢弃；合并是字符串级操作，不做额外解析。
- **LRCLIB**（`https://lrclib.net/api/search?q=` 或 `track_name=`，读取免认证）：
  - 请求头带 `User-Agent: okashi/<version> (+https://github.com/whitehair-failure/Sakura_Uta)`；
  - 候选过滤：`normalizeForMatch` 后 标题与艺人**精确相等**、`syncedLyrics` 非空；多候选取第一条（若将来拿到时长，可升级为 `/api/get` + 时长 ±2s 精确匹配，接口预留 `durationMs?` 参数）；
  - 429 读 `Retry-After` 退避一次后重试；超时 10s；
  - base URL 为导出常量（为自建实例留口）；
  - `plainLyrics`（无时间戳）**不可用**（本应用需要逐行时间轴）。

## 6. 落盘（`naming.ts` / `planner.ts` / `downloader.ts`）

- 目标路径：`relative = 导入/<平台展示名> - <歌单名>/<歌手 - 标题>`；
  - 音频：`<audioDirs[0]>/relative.<ext>`；歌词：`<lyricsDirs[0]>/relative.lrc`（默认 lyricsDirs=audioDirs；两目录不同亦按相对路径配对）。
  - 音频根/歌词根取**首个**配置根（`workspaceConfig.getWorkspacePaths()`）。
- `ext`：取直链 URL 的扩展名，白名单外一律 `.mp3`（与 scanner 的 `AUDIO_EXTENSIONS` 对齐：`.mp3/.flac/.wav/.m4a/.ogg/.aac/.opus`）。
- 清洗规则（NFC 起手）：去控制字符 → Windows 非法字符 `< > : " / \ | ? *` 替换为 `_` → 折叠连续空白为单空格 → 去结尾 `.` 与空格 → 截断至 120 字符（保留扩展名）→ 空串回落 `Unknown`。艺人 `join('、')`；文件名 `${artist} - ${title}`（保持唯一一处 ` - ` 分隔，兼容 `songLibraryService.parseSongIdFallback`）。
- 写入次序：下载到 `<final>.part`（scanner 与 watcher 都忽略 `.part`）→ rename 为正式名 → 写 `.lrc`。保证 watcher 只在 lrc 出现时触发一次有效增量索引。
- 去重：目标音频已存在 → `skipped`（不比较内容）；批内同名 → 扩展名前加 ` (2)`、` (3)`…；同批重复曲目（同平台同 id）只处理一次。
- 取消：置取消标记 → 不再调度新曲 → abort 在飞请求 → 删 `.part`；已完成文件保留；state → `cancelled`。

## 7. 桌面接线（批次 B）

- `main/services/importService.ts`：模块级单飞状态（`ImportProgress` + 预览缓存 `Map`/单值）。依赖方向：`workspaceConfig`（读 audioDirs/lyricsDirs）→ `importService` →（`libraryIndexer.scheduleAutoIndex('import')`）→ `apiServer`。不 `new Database`、不 spawn（天然满足既有门禁）。
- HTTP 契约（`main/handlers/importHandlers.ts`，纯 transport）：
  | 方法/路径 | 请求 | 成功 | 失败 |
  |---|---|---|---|
  | `POST /api/import/preview` | `{url}` | 200 `{platform,id,name,trackCount,unplayableCount,tracks:[…]}` | 400 坏输入 / 502 拉取失败 / 409 有任务在跑 `{error}` |
  | `POST /api/import/start` | 无 body | 200 `{started:true}` | 400 无预览 / 409 运行中 |
  | `GET /api/import/status` | — | 200 `ImportProgress` | — |
  | `POST /api/import/cancel` | — | 200 `{cancelled:boolean}` | — |
- 任务完成后（含部分失败/取消但有文件落盘）→ `scheduleAutoIndex('import')`；逐曲失败只进 `results`，不抛给 handler。
- renderer：`views/ImportView.vue` + `composables/useImport.ts`；`apiPost/apiGet` 一律经 `apiClient`；`running` 时轮询 800ms，离开视图即停；无 IPC、无原生面。
- 路由三处同步（漏一处会被 `pnpm check:app-shell` 拦下）：`router.ts`（`{path:'/import', name:'import', component: ImportView}` + `SIDEBAR_ITEMS` 增 `{id:'import', label:'导入', icon: Download}`）、`types/ui.ts` 的 `ViewId`、`useViewBindings.ts` 的 case。视图 CTA 唯一：主按钮「开始导入」，其余动作次级/ghost（DESIGN.md）。

## 8. 测试与门禁

**包内离线单测**（fixture JSON + 临时夹具目录，零网络；`tsx --test tests/**/*.test.ts`）：
- `playlist-url`：各 URL 形态（`#/playlist?id=`、`/playlist?id=`、`/m/playlist/`、`y.music.163.com`、纯 ID）golden + 非法输入；
- `naming`：非法字符 / 超长截断 / 结尾点空格 / 多艺人 / 空标题；
- `match`：旧分支用例移植（相等 / 包含 / 缺艺人 / 负例）；
- `lyrics`：tlyric 同时间戳合并 golden（含无匹配时间戳丢弃、空译文）；
- `planner`：已存在跳过 / 批内重名序号 / 相对路径计算（audio 与 lyrics 根不同也成立）；
- `runner`：mock provider 注入——主平台成功 / 置灰换源命中 / 全失败 / 无歌词不落盘 / 取消清理 `.part`；
- `lrclib`：fixture 响应（命中 / 过滤掉不同曲目 / 429 Retry-After / 超时）。

**架构门禁**（`tests/check-architecture.mjs` 的 `GATES` 追加，并按文件内「夹具自检」惯例补自检）：
- `import-provider-single-implementation`：scopes `['packages','apps/desktop/src']`；pattern 取**导入语句形态** `/from\s*['"]@meting\/core|require\(\s*['"]@meting\/core/`（⚠️ 不要用裸 `/@meting\/core/`——`src/meting.d.ts` 的 `declare module '@meting/core'` 会误命中）；allowlist `packages/music-import/src/providers/meting.ts`。
- `renderer-no-external-music-domains`：scopes `['apps/desktop/src/renderer']`；pattern `/music\.163\.com|lrclib\.net|y\.qq\.com|kuwo\.cn|kugou\.com/`。

**实网冒烟**：`scripts/probe-import.mjs`（默认 dry-run：解析 + 取源 + 歌词探测，不写任何文件；`--out <dir>` 才落盘到指定临时目录）；根 `package.json` 增 `probe:import` 入口。

**CLI dry-run**：`packages/cli` 增 `import --plan <url>`（打印歌单/换源/歌词计划，零副作用）。

## 9. 兼容与回滚

- 纯新增：不动 schema / 索引 / 搜索 / NLP / 既有路由；不改 `apiClient` 头部媒体字节例外清单。
- 回滚：删 `packages/music-import`、删 `importService/importHandlers` 与 `apiServer` 挂载段、删视图与三处路由注册、删两条门禁与脚本；无数据残留（已下载文件与曲库记录属于用户数据，不做自动清理）。
- 提醒：导入完成后无需重建，watcher 或显式触发一次增量索引即可（包间解析走 dist——被打包/桌面引用前先 `pnpm build`）。

## 10. 风险与留白

- **逆向接口腐烂**（Meting 全家）：错误显式上报；替换点隔离在 `providers/meting.ts` 一个文件。
- **`@meting/core` 单点**：MIT、零依赖、上游 2026-02 仍发版；无 TS 类型由本地声明 + 形状校验补。
- **LRCLIB 单点**：免认证但单维护者，429 需遵守；base URL 可配、可自建。
- **无标签文件的展示质量**：标题/歌手回退解析 `songId`（带子目录时较粗）——MVP 接受的已知代价，后续如需可加标签写入（另立决策）。
- **代理**：不特别处理（Node fetch 不读系统代理）——已知限制。
- **网易云歌单时长缺失**：Meting 格式化输出不含时长，预览不展示；LRCLIB 走精确标题/艺人匹配。

## 11. 历史取舍记录（旧分支 listen1_back_end / f91fc6b）

| 资产 | 处置 | 理由 |
|---|---|---|
| 统一契约（OnlineTrack/PlaylistRef）、换源编排、`match.ts` | 思路移植，代码重写为导入语义 | 与「落盘导入」的数据流同构，但终点从"播放 URL"变为"本地文件" |
| `registry.ts` / `service.ts`（LRU、trackMemo、resolveTrackUrl） | 不复用 | 面向临时播放会话；导入不需要 memo/URL TTL 缓存 |
| cookie-jar / http/client / crypto（四平台加密） | 不复用 | 端点与加密已失效；请求层由 `@meting/core` 自带（超时/重试），本包只加串行化与间隔 |
| 旧 ADR-0012「在线曲目不入索引、临时播放」 | **有意反转**（见 ADR-0041） | 反转支点：产物是普通本地文件，对索引链路零 schema 改动 |