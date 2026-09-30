# 技术设计 — 在线音乐平台 Provider 集成

对应任务：`08-09-online-music-providers`。需求与验收见 [prd.md](./prd.md)，决策背景见 [ADR-0012](../../docs/adr/0012-online-music-providers.md)。

本文只写"怎么建"：边界、契约、数据流、取舍、回滚形态。

## 1. 总体架构

```
renderer (未来任务)
   │  fetch http://localhost:3001/api/online/*
   ▼
apps/desktop/src/main-dev.ts          ← 新增 /api/online/* 路由族（handler 链）
   │  import { OnlineMusicService }
   ▼
packages/online-music                 ← 新包（Node 独立、无 Electron、无 SQLite）
   ├── service.ts       OnlineMusicService（编排：路由→provider→换源→缓存）
   ├── registry.ts      provider 注册表 + 能力探测
   ├── providers/       netease / qq / kuwo / migu 适配器
   ├── http/            fetch 封装（Referer/UA/cookie 注入、重试、限流）
   ├── cookie-jar.ts    每平台内存 cookie jar
   ├── cache.ts         LRU + URL TTL
   ├── lyrics.ts        LRC → 时间轴 + jp-nlp 实时富化
   └── types.ts         统一契约类型
   ▼
@okashi/cli            ← 新增 online 子命令族（search/url/lyric/playlist）
```

关键取舍：**在线能力完全收敛在 `packages/online-music`**，桌面端 backend 只做薄接线（与 `@okashi/search`、`@okashi/jp-nlp` 的接线方式同构）。这满足根 AGENTS"核心逻辑放 packages、Electron 只是壳"，也让 CLI 与单测天然可复用。

## 2. 统一契约（types.ts）

Promise 化，彻底替换 listen1 的 `{success: fn}` thunk 与 `async` 库编排。核心类型（命名对齐仓库习惯）：

```ts
export type PlatformId = 'netease' | 'qq' | 'kuwo' | 'migu';

export interface OnlineTrack {
  platform: PlatformId;
  id: string;                 // 平台内曲目 id
  title: string;
  artist: string;
  album?: string;
  durationMs?: number;
  coverUrl?: string;
  playable: boolean;          // 置灰判定结果（fee/purl/copyright）
  unplayableReason?: 'vip' | 'copyright' | 'paid' | 'unknown';
}

export interface OnlinePlaylistMeta { platform; id; name; coverUrl?; trackCount?; author?; }
export interface OnlinePlaylistDetail extends OnlinePlaylistMeta { tracks: OnlineTrack[]; description?; }

export interface SearchOptions { type?: 'song' | 'playlist'; page?: number; pageSize?: number; }
export interface SearchResult { tracks: OnlineTrack[]; playlists: OnlinePlaylistMeta[]; hasMore: boolean; }

export interface TrackUrlResult { url: string; bitrateKbps?: number; expiresAtMs?: number; }
export interface LyricResult { lrcText: string; translatedLrcText?: string; }
```

`MusicProvider` 接口（所有平台实现）：

```ts
export interface MusicProvider {
  readonly platform: PlatformId;
  search(keyword: string, opts?: SearchOptions): Promise<SearchResult>;
  showPlaylist(opts?): Promise<{ playlists: OnlinePlaylistMeta[]; hasMore: boolean }>;
  getPlaylistFilters(): Promise<PlaylistFilters>;           // 无则返回空结构
  getPlaylist(ref: PlaylistRef): Promise<OnlinePlaylistDetail>;   // ref 带 kind: playlist|album|artist|toplist
  getTrackUrl(track: OnlineTrack): Promise<TrackUrlResult>;       // 置灰/失败 → throw ProviderError
  getLyric(track: OnlineTrack): Promise<LyricResult>;
}
```

**错误模型**：`ProviderError extends Error`，携带 `platform`、`code`（`unplayable` | `network` | `parse` | `token_expired` | `not_found`）、可重试标记。**禁止**吞错返回空数组（ADR-0011 静默降级教训）。置灰不算错误——`playable:false` + reason，属正常业务结果。

## 3. 各平台适配要点（从 listen1 移植的改造清单）

共同改造：axios → 原生 fetch；DOMParser → 轻量正则/自写解析（不引 cheerio，HTML 爬取面窄）；`btoa` → `Buffer.from(x).toString('base64')`；`window.forge` → npm `node-forge`（仅 netease 需要）。

- **netease**：weapi（AES-CBC×2 + RSA，保留 `padStart(256,'0')` 细节）与 eapi（AES-ECB + MD5 签名）用 node-forge/node:crypto 复刻；播放走 `interface3.music.163.com/eapi/song/enhance/player/url`，br=999000，请求前种 `os=pc`；搜索/歌词需注入 `Referer: https://music.163.com/`；自动种 `_ntes_nuid/_ntes_nnid3/NMTID`。置灰：`fee===1||fee===4`。歌词含 tlyric 翻译。
- **qq**：统一走 `u.y.qq.com/cgi-bin/musicu.fcg`（搜索 `DoSearchForQQMusicDesktop`、播放 `vkey.GetVkeyServer/CgiGetVkey`，guid=10000、uin=0）；服务端拒 320k，直接请求 128k（M500）；`purl` 空即置灰；歌词 GET `fcg_query_lyric_new.fcg` 需 `Referer: https://y.qq.com/`；榜单先正则爬 `top.html` 拿 period。`g_tk` 用固定值 5381。
- **kuwo**：核心是 token 机制——先 GET `https://www.kuwo.cn/` 让服务器种 `Hm_Iuvt_*` cookie，读出后用 XOR 哈希算 `Secret` 头；`success===false` 视为 token 过期，刷新重试一次。播放/歌单/搜索走 `www.kuwo.cn/api/*`；歌单元信息走 `nplserver.kuwo.cn`（免 token）；歌词走 `m.kuwo.cn/newh5/singles/songinfoandlrc`（免 token、无翻译）。
- **migu**：端点无签名最干净。播放 GET `app.c.nf.migu.cn/MIGUM3.0/strategy/pc/listen/v1.0`，头 `channel: '0146951'`、`uid: 1234`，toneFlag 按质量位映射（默认 PQ，最高试 SQ/ZQ）；搜索 `app.u.nf.migu.cn/pc/resource/song/item/search/v1.0`；歌词优先取搜索结果的 `lrcUrl/trcUrl`，兜底 `getLyric?copyrightId=`；榜单爬 `music.migu.cn/v3/music/top/{board}` 内嵌 JSON。置灰：`copyright===0`。

## 4. HTTP 层（http/）

`createHttpClient({ platform, baseHeaders, cookieJar })` 返回带默认头（UA、平台 Referer）的 fetch 包装，职责：

- 自动附 cookie jar 的 Cookie 头、回写 Set-Cookie。
- 统一超时（AbortController，默认 15s）与有限重试（网络错 2 次，token_expired 触发 provider 刷新回调后重试 1 次）。
- **并发限流**：简单信号量（每平台默认并发 ≤ 4），重点保护歌单详情 N+1 场景与换源撞库。
- 明文 http 端点（kugou 已不在本期；migu/qq 个别）统一升 https，失败再回退。

## 5. Cookie jar（cookie-jar.ts）

每平台一个内存 jar：`Map<name, {value, domain?, path?, expires?}>`。`get()` 拼 Cookie 头，`setFromHeaders()` 解析 Set-Cookie。进程重启清空重种（符合 ADR-0012 决策）。kuwo jar 预置触发"先访问首页"逻辑；netease jar 初始化时种 `_ntes_nuid` 系。**不持久化、不跨平台共享。**

## 6. 缓存（cache.ts）

- 通用 `LruCache<K,V>`（容量 100，TTL 1h，对标 listen1），用于歌单详情 / 搜索结果。
- `TrackUrlCache`：以 `platform:id:bitrate` 为键，值含 `expiresAtMs`（netease/migu 短、qq/kuwo 相对长，按平台常量），命中且未过期才返回，否则重取。
- 全部内存态，进程退出即失效。

## 7. 自动换源（service.ts）

`OnlineMusicService.resolveTrackUrl(track)`：先试原平台；抛 `unplayable`/`not_found`/`network` 时，按 `autoChooseSources`（默认 `['kuwo','qq','migu']`，排除原平台）以 `title + artist` 依次 search → 取最相似首条 → getTrackUrl。相似度用归一化标题/艺人包含匹配，避免撞错歌。并发限流保护。命中即返回（带 `resolvedFrom` 标记），全失败抛聚合 `ProviderError`。默认开启，可由调用方关闭。

## 8. 歌词富化（lyrics.ts）

`enrichLyric(lrcText, translatedLrcText?)`：用 `@okashi/lyric-parser` 的 `parseLrcWithStats` 解析出时间轴行，对每行 `original_text` 调 `@okashi/jp-nlp` 的分析入口（与桌面端展示同款）算 token，生成 furigana/romaji 所需的 `{ surface, reading }` 结构（罗马音按空格分段，沿用 `formatKanaAsSpacedRomaji` 约定）。翻译行同样处理。返回结构化行数组，供 backend 序列化。**不落库**——纯内存计算，单次 analyze ~0.013ms，成本可控。jp-nlp 需在 Node 环境可用（已是 package，worker_threads 承载，复用桌面端现有初始化路径或在包内自建 analyzer 实例——实现时以能独立单测为准）。

## 9. 后端接线（apps/desktop/src/main-dev.ts + handlers）

新增 `src/services/handlers/onlineHandlers.ts`，注入式签名 `handleOnlineXRequest(req, res, context)` 与现有 handler 一致，注册进 handler 链：

- `GET /api/online/search?keyword=&platform=&type=&page=`
- `GET /api/online/playlists?platform=&filter=&page=`（广场）
- `GET /api/online/playlist-detail?platform=&kind=&id=`
- `GET /api/online/track-url?platform=&id=&title=&artist=`（内部走换源）
- `GET /api/online/lyric?platform=&id=&title=&artist=`（返回富化结构）

`context` 注入一个进程级 `OnlineMusicService` 单例。CORS 白名单已覆盖 renderer origin，无需改。同步更新 `src/renderer/env.d.ts` 增加在线 API 类型（为前端任务预留）。`main.ts` 无需改（HTTP 直连，不走 IPC——与现状一致）。

## 10. CLI 接线（@okashi/cli）

新增 `online` 命令组：`online search <kw> [--platform]`、`online url --platform --id --title --artist`、`online lyric ...`、`online playlist --platform --id`。直接实例化 `OnlineMusicService`（Node 环境，无需 backend），打印人类可读结果。满足 packages"可 CLI 调用"硬约束，也是无头回归手段。

## 11. 测试策略

- **单测（不依赖外网）**：契约形状、置灰判定（fee/purl/copyright 各分支）、LRU/TTL、cookie jar 解析、换源编排（mock provider 注入）、相似度匹配、netease 加密向量（用已知明文/密文对做 golden test）、kuwo Secret 哈希 golden test。
- **集成（mock fetch）**：http 层重试/超时/限流。
- **手动冒烟（真实网络）**：四平台各跑一遍 search→trackUrl→lyric，记录到 implement.md 的验证清单。
- 沿用仓库 `tsx --test tests/**/*.test.ts` 惯例。

## 12. 兼容性与回滚

- 纯新增：不改本地索引/搜索/NLP schema，`/api/search` 零改动，`rebuild` 无影响。
- 回滚形态：删 `packages/online-music`、移除 main-dev.ts 的 online handler 注册与 CLI 命令即可，无数据残留（不落盘）。
- 新依赖：`node-forge`（netease 加密）。需评估体积与许可证（MIT，可接受）。其余用原生能力。

## 13. 开放问题（实现期确认）

- jp-nlp analyzer 在 online-music 包内的实例化方式：复用 worker 还是进程内直调（以单测可跑为准，倾向进程内直调避免 worker 生命周期管理）。
- netease 手机号登录接口的验证码风控——本期不做登录，仅确认匿名端点可用性。
- qq 榜单 period 爬取的脆弱性：若 top.html 结构变化，榜单能力可先降级为 not_supported 显式报错。
