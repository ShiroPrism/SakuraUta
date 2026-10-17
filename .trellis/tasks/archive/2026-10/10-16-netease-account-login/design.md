# 技术设计：网易云音乐账号登录与登录态集成

> 依据：本目录 `research/splayer-next-survey.md`（外部参考，AGPL 边界）+ `research/codebase-integration-notes.md`（本仓接线点）。
> 基线提交 `6b3a30c`；相关 ADR：0038 / 0041 / 0042 / 0043 / 0044。
> ⚠️ 标「**待确认**」的决策待用户拍板后进入 `implement.md` 执行；其余为推荐方案。

## 1. 边界（新增 / 扩展文件）

```
packages/music-import/src/
├── providers/netease-session.ts     【新增】最小会话客户端（QR / 账号 / 用户歌单 / 喜欢列表 / 续期 / 登出）
│                                        自实现 eapi（+按需 weapi）；纯 Node；fetch 可注入（单测 stub）
├── providers/meting.ts              [扩] 可选 cookie 注入（合并语义、每次 site() 后重设）
│                                        + url() 结果附带完整性信号（freeTrialInfo / size）
├── types.ts                         [扩] SourceChannel += 'netease-session'；SessionSourceProvider 接口
├── import-runner.ts                 [扩] resolveTrackSource 增加「登录态首段」（deps.session，可选）
├── playback.ts                      [扩] resolvePlaybackUrl 已存通道分支认 'netease-session'
└── index.ts                         [扩] 导出

apps/desktop/src/main/
├── services/neteaseSessionService.ts【新增】会话唯一所有者（safeStorage 持久化 / 状态机 / 失效 / cookie 提供者）
├── services/remotePlaybackService.ts[扩] getClient() 注入 cookie；会话变化清直链缓存；asSourceChannel 扩值
├── services/importService.ts        [扩] startAccountImport / startSync 传 kind + cookie（会话可用时）
├── services/libraryIndexer.ts       [扩] import-online / download-remote 任务透传 sessionCookie + playlistKind
├── handlers/neteaseAuthHandlers.ts  【新增】/api/netease-auth/*（transport，零业务）
├── server/apiServer.ts              [扩] 路由注册
└── workers/indexWorker.ts           [扩] 读 remote.sessionCookie / remote.playlistKind 分派取歌单；下载任务同理注入

apps/desktop/src/renderer/
├── views/ImportView.vue             [扩] 「网易云账号」区块（状态 / 登录 / 二维码 / 我的歌单 / 我喜欢）
├── composables/useNeteaseAccount.ts 【新增】账号态与歌单列表（经 apiClient）
└── utils/apiClient.ts               [扩] netease-auth 系列方法
（PlaylistView 复用既有「同步」按钮，无改动；设置页不改）

packages/indexer/src/remote.ts       本设计预计无需改动（无 schema 迁移）
```

## 2. 关键设计决策

### D1 能力落位：会话客户端进 `@okashi/music-import`，状态与服务进 desktop main

- **加密/协议逻辑**（QR、账号、歌单、喜欢、续期、登出、login 所需 eapi/weapi）→ `music-import/src/providers/netease-session.ts`。
  理由：ADR-0041 决策 2「provider 层唯一实现、Node 可单测」；与 `qq-anon.ts`/`kuwo-anon.ts`（自实现加密 + 出处注释）同构；worker 与 main 都能用同一实现。
- **状态与持久化**（会话生命周期、safeStorage、失效信号、cookie 提供者）→ `apps/desktop/src/main/services/neteaseSessionService.ts`。
- ⚠️ 该文件**不得 import `@meting/core`**（`import-provider-single-implementation` 门禁）；与 meting 的协作走接口注入。
- 否决备选：
  - 「main 内自建客户端」→ 第二实现、不可单测、与 provider 单一实现纪律冲突；
  - 「新 package `@okashi/netease`」→ ADR-0038 明确不做新 package，且无必要性。

### D2 凭据纪律：只进 Main，绝不进 Renderer；持久化用 safeStorage，且**不降级明文**

- `/api/netease-auth/*` 响应只含展示态（`loggedIn / uid / nickname / avatarUrl / vipType / qrKey / qrSvg / storage`），**任何响应体不含 cookie**。
- 持久化：`data/netease-session.bin` = `safeStorage.encryptString(JSON.stringify({cookie, uid, savedAt}))`。
  - ⚠️ 会话文件路径的解析放 `workspaceConfig`（路径解析唯一来源），不散落。
  - `safeStorage.isEncryptionAvailable() === false` 时：**不写明文**——降级为「仅本次运行（内存）」并在 UI 明示（status.storage = 'memory'）。
- 日志：cookie 值永不落日志/错误消息（统一 `redactCookie()` 工具；worker 侧同样遵守）。
- 退出登录：先调服务端 `/api/logout`（失败不阻断），随后清内存 + 删文件。
- **例外（待确认）**：`import-online` / `download-remote` 的取源发生在 worker 内 ⇒ cookie 经 `workerData` 传入（同进程线程、仅内存、不落盘、不日志）。此为「Main 管理」边界的唯一放宽点，理由与形态写进 ADR-0045。若不允许，则在线导入只能退回匿名链（功能缩水，不推荐）。

### D3 登录态取源 = 新解析通道 `'netease-session'`（插在取源链最前）

`SourceChannel += 'netease-session'`（label「账号登录态」）；落 `remote_tracks.source_channel`（TEXT 列，**无 schema 变更**）。

`resolveTrackSource` 首段（仅当 `track.platform==='netease'` 且注入了 `deps.session`）：

```ts
export interface SessionSourceAttempt {
  ok: boolean;
  url?: string;
  /** ok=false 的归类（六类区分里的四类；完整/试听在 ok 与 detail 中体现）。 */
  failure?: 'no_entitlement' | 'no_copyright' | 'session_invalid' | 'network';
  detail: string;            // 用户可读；不含 cookie
}
export interface SessionSourceProvider {
  /** 尝试用登录态解析完整直源；null = 当前无会话（整段零开销跳过）。 */
  tryResolveFullSource(track: RemoteTrack): Promise<SessionSourceAttempt | null>;
}
```

失败分类 → 回退决策表（用户需求「根据失败类型决定是否回退、避免无意义重试」的落地）：

| 登录态取源结果 | 判定信号 | 归类文本 | 回退 | 副作用 |
| --- | --- | --- | --- | --- |
| 完整音源 | url 非空 且 完整性判定通过 | — | 直接使用（channel=`netease-session`） | — |
| **试听片段** | `freeTrialInfo != null` 或 字节/时长指纹命中 | 「仅试听片段（当前账号无该曲权益）」 | ✅ 继续既有链（gdstudio → 换源） | `failureKinds += platform_marked`（根因保留，ADR-0043 决策 5.1 纪律） |
| 无权限（url 为空） | `url==null` 且 非版权态 | 「无权限」 | ✅ 继续既有链 | 同上 |
| 下架 / 无版权 | `url==null` + 平台码 | 「无版权或已下架」 | ✅ 继续既有链 | 同上 |
| **登录失效** | 301 / -201 / 「需要登录」码 | 「登录已失效，需重新登录」 | ✅ 继续既有链（匿名仍可用） | 通知会话层标记失效（由 desktop 实现方负责） |
| 网络失败 | fetch 异常 / 超时 | 「网络失败」 | ✅ 继续既有链 | **不重试登录态**（一次即过；重试预算留给既有链） |

- **完整性判定（防误判为成功的硬闸门）**，单一实现（music-import，含单测）：
  1. 首选 `freeTrialInfo`（来自 `meting.raw` 的 `data[0]`，meting 解码会丢它，raw 不会）；
  2. 退化：字节指纹 —— `size` 反推 `size*8/durationMs*1000`，命中「≈128kbps 且时长≈30s」或 `size` ≈ 481,115（ADR-0043 实测常量）⇒ 片段；
  3. `durationMs` 缺失时（liked 曲目等）：只认信号 1 + `size ≤ 512KB` 保险丝（宁严勿宽）。
- `playable` 门禁**不放松**：session 段失败后，`playable=false` 的曲仍不会走匿名平台直试（照旧进 gdstudio）。

### D4 通道延续：播放期与「下载为本地」都认 `'netease-session'`

- `resolvePlaybackUrl` 已存通道分支：`'netease-session'` 与 `'gdstudio'` 同构——先用 session 重取直链；失败（含未登录/失效）落全链（全链首段若无会话自动跳过 ⇒ 行为等于今天的匿名链）。
- `remotePlaybackService.asSourceChannel()` 扩值；`SOURCE_CHANNEL_LABELS` 扩 label（PlaylistView 的来源标注自动生效）。
- `download-remote`（worker）与 `import-online` 一样在 deps 里注入 session ⇒ 「播放期与下载为本地必须沿用 `source_channel`」纪律自动成立（memory 里那条「只播 30 秒」事故的防复发面）。
- ⚠️ **升级注意**（写进 change-log）：旧版本软件读新库时 `source_channel='netease-session'` 会被收敛成 `null` ⇒ 退回平台直试（可能只播 30 秒）。这是既有的前向兼容缺口（与 `gdstudio` 值相同性质），在 ADR/change-log 明示。

### D5 个人歌单数据流：完全复用在线歌单体系，零新表零新抽象

- **列表读取**（只读展示）：`GET /api/netease-auth/playlists` → session client：
  - `userPlaylists(uid)`：`POST /api/user/playlist` `{uid, limit:1000, offset:0, includeVideo:true}`（weapi；响应含 `subscribed` 区分创建/收藏）；
  - 「我喜欢的音乐」摘要：`likedIds(uid)` 只取计数（列表不展开）。
- **导入 / 同步**：复用 `import-online` 任务。扩展 worker 参数（缺省时行为逐字不变）：

  ```ts
  remote?: {
    provider: 'netease';
    playlistId: string;
    importMode: 'create' | 'sync';
    knownLyrics?: Record<string, string>;
    playlistKind?: 'public' | 'user' | 'liked';   // 新增；缺省 'public'
    sessionCookie?: string;                        // 新增；缺省 undefined（匿名）
  }
  ```

  worker 取歌单分派：
  - `public`：现状不变（`client.playlist(id)`）；
  - `user`：cookie 注入的 meting `playlist(id)`（私密歌单必须登录态）；
  - `liked`：`session.likedIds(uid)` → `session.songDetails(ids)` 批量取元数据 → 组装 `RemotePlaylist { id: 'likelist:<uid>', name: '我喜欢的音乐', tracks }` → 进既有 `runOnlineImport`。
    - `playable` 映射：歌曲详情若含 `fee` 则复用 `feeToPlayability` 口径；不含则 `playable: true`（可播性交给取源链表达）——**实现期以探针核实**。
- **`remote_playlists.external_playlist_id`**：`likelist:<uid>` 合成 id（TEXT + UNIQUE 天然容纳，**无迁移**）。uid 持久化的价值：① 同步时知道向谁的 likelist 取数；② 换号后校验（当前会话 uid ≠ 存储 uid ⇒ 显式拒绝并提示，防止把 A 的列表同步成 B 的数据）。
- **触发面**：
  - 账号歌单导入：`POST /api/netease-auth/import` `{playlistId, kind}` → `importService.startAccountImport()` → 复用 `startOnlineRun`（409 busy / 明确错误）；
  - 同步：既有 `POST /api/remote-playlists/sync`（PlaylistView 按钮）→ `importService.startSync()` 内按 `external_playlist_id` 前缀判定 kind，并从会话服务取 cookie（登录时）——**handler 不动、UI 不动**。
- **退出登录后**：已导入的行/投影/缓存**全部保留**（用户资产，可继续播放可匿名解析的曲）；`likelist` 同步显式报「需要登录网易云账号」（`playlist_unavailable` + 文案）。

### D6 最小端点集与加密选型（不做 xeapi）

| 用途 | 端点 | 加密 | 依据 |
| --- | --- | --- | --- |
| 取 QR key | `/api/login/qrcode/unikey` `{type:3}` | eapi | SPlayer 默认 eapi |
| 轮询扫码 | `/api/login/qrcode/client/login` `{key,type:3}` | eapi | 同上；803 时 set-cookie 带 MUSIC_U |
| 登录态/Profile | `/api/w/nuser/account/get` | **eapi（批 0 实证 ✅）**；weapi 备用（复刻未调通） | 注意 `anonimous` 匿名壳 |
| 续期 | `/api/login/token/refresh` | eapi（批 0：无凭据 code=301 = 需要登录信号） | 响应 cookie 检 `MUSIC_U=` |
| 登出 | `/api/logout` | eapi | 仅打断服务端 session |
| 用户歌单 | `/api/user/playlist` | eapi 优先（**待登录态实测**）；weapi 备用 | `subscribed` 标记 |
| 喜欢 ids | `/api/song/like/get` `{uid}` | eapi | 只有 id |
| 歌曲详情（批量） | `/api/v3/song/detail`（字段待实测） | eapi | likelist 用 |
| 播放地址 | **A**：meting v0 `/api/song/enhance/player/url` + cookie + raw 读 `freeTrialInfo`；**B**：自实现 v1 `/api/song/enhance/player/url/v1` `{ids,level,encodeType}` | A: eapi（批 0 ✅）；B: eapi（待实测） | **待真实会话裁决** |

> **批 0 实测（2026-10-16，`pnpm probe:netease-auth` 无凭据组全过）**：自实现 eapi 可用（unikey 200 / qr-check 801 / account/get eapi 200 / refresh 301）；weapi 复刻返回 HTTP 200 空体、未调通 ⇒ **暂不启用，留作备用**。→ 冻结「**eapi 优先、weapi 备用**」。播放地址 A/B 与凭据组待批 1 登录链路跑通后用真实会话复跑（`--cookie`）；完整记录见 `research/splayer-next-survey.md` §10。

- 完整性判定的 raw 读取支点：`@meting/core` 的 `url()` 解码只输出 `{url,size,br}`，但 `meting.raw` 是**原始响应 JSON**（与 playlist/search 读 raw 同法）⇒ 不必新端点即可拿到 `freeTrialInfo`/`fee`。
- **不实现 xeapi / 不用 anti-cheat token**（只读场景；如未来必需另行决策）。

### D7 QR 渲染与依赖（待确认）

- **main 侧生成 QR**：`GET/POST /api/netease-auth/qr` 返回 `{qrKey, qrSvg}`（SVG 字符串）。
  - 理由：① 若把含 `music.163.com` 的 content 交给 renderer 拼装，会命中 `renderer-no-external-music-domains` 门禁并把外部域名带进 renderer；② 二维码内容（可一次扫码登录）隔离在 main 信息面，renderer 只画图。
- 依赖：**`qrcode-generator`**（MIT、零运行时依赖、纯 JS，~10KB）——本任务唯一新依赖。
  - 备选：`qrcode`（MIT 但带 PNG/CLI 等冗余面）；或降级为「显示可复制的登录链接 + 提示」（不推荐，体验差）。
- renderer 渲染：`v-html` 注入自家生成的 SVG（内容不可控面小；实现时可用 DOMParser 校验 svg 根再插入）。QR 过期（800）⇒ UI 展示「已过期，点击刷新」，**不做后台轮询**（弹窗关闭即停）。

### D8 UI 落点（待确认）

- **ImportView 账号区块**（唯一入口）：未登录 = 「连接网易云账号」按钮；已登录 = 头像 + 昵称 + 会员标记 + [刷新状态 / 退出]；下方「我的歌单」列表（创建/收藏标记 + 逐个「导入」按钮；已导入标记）+「我喜欢的音乐」单独一行（导入/同步）。
- PlaylistView 复用既有同步按钮（零改动）；设置页不改。
- 全部经 `useNeteaseAccount.ts` → `apiClient`（HTTP）；不新增 IPC、不新增媒体字节例外。

### D9 cookie 注入细节（实现期最易踩的三个坑）

1. `@meting/core` 的 `site()` **重置 header（含 Cookie）** ⇒ 注入必须「每次 `site()` 之后」执行（封装在 `DefaultMetingClient` 内，调用方无感）。
2. `meting.cookie()` 是**整体覆盖**语义 ⇒ 注入值 = `默认设备 cookie + '; ' + 会话 cookie`（合并而非替换；默认 cookie 从 `site()` 后的 header 读或从 provider 常量重建）。
3. eapi 请求体 `header` 字段：meting 的实现已包含设备族字段；会话 cookie 只需要体现在 **Cookie 请求头**（meting 的 eapi 把 `this.header` 并入 HTTP 头）。批 0 探针核验服务端是否要求 `MUSIC_U` 同时出现在 cookie 头（预期：是）。

### D10 会话校验 / 续期 / 失效的时机（防抖、不轮询）

- 校验时机：应用启动后**惰性**（首次打开导入页 / 首次需要会话的取源）→ `account/get`；以及任何取源返回 `session_invalid` 时标记失效。
- 续期时机：显式「刷新状态」按钮 + 每次成功校验后顺带 `token/refresh`（若有新 cookie → 回写存储）。
- **无后台轮询**；失效标记后不再自动重试登录态段（等用户重新登录），避免无意义网络请求。

### D11 缓存联动

- 会话变化（登录成功 / 登出 / cookie 更新）→ 调 `remotePlaybackService.invalidateAllPlaybackUrls()`（新增导出）清空直链 TTL 缓存，避免旧会话解析结果残留。
- `coverUrlCache` 不受影响（封面与账号无关）。
- 音频缓存（`data/cache/remote-audio`）不受影响（缓存的是字节内容，与解析来源无关；其正确性由 D3/D4 的通道纪律保证）。

## 3. 数据流

```
[登录]
ImportView → POST /api/netease-auth/qr → {qrKey, qrSvg}
          → 轮询 GET /api/netease-auth/qr/status?key=…
             ├ 801/802 → 继续轮询
             ├ 800 → 过期（UI 刷新）
             └ 803 → session service：set-cookie 落内存 → account/get 拿 profile
                      → safeStorage 写盘 → 返回展示态

[取源（导入/播放/下载共用）]
resolveTrackSource:
  ⓪ 登录态段（netease + 有会话）→ 完整 ⇒ return(channel='netease-session')
                                    └ 否则按失败表回退 ①
  ① 原平台直试（playable） ② gdstudio ③ 换源（既有三段不动）
  落库：source_provider / source_id / source_channel

[个人歌单]
GET /api/netease-auth/playlists → 列表（subscribed 标记）
POST /api/netease-auth/import {playlistId, kind='user'} → startOnlineRun → worker [import-online]
   worker: kind=user → cookie 注入 meting.playlist(id)
           kind=liked → session.likedIds(uid) → session.songDetails(ids) → 假 RemotePlaylist
   → runOnlineImport（落 remote_tracks + 歌词）→ 收敛链（reproject → enrich）→ emitLibraryUpdated
同步：PlaylistView「同步」→ /api/remote-playlists/sync → startSync 判 kind + 带 cookie → 同上（knownLyrics 只补缺）
```

## 4. 兼容性与风险

| 项 | 影响 |
| --- | --- |
| 匿名链路 | **零变化**（deps.session 缺省 ⇒ 首段跳过；worker 参数缺省 ⇒ 现状路径） |
| `playable` 门禁 / `SOURCE_FAILOVER_ORDER` / gdstudio 行为 | **不动** |
| schema | **无迁移**（`source_channel` 增值、`likelist:<uid>` 合成 id 均在既有列内）；若实现期发现需要补列，走 `ensureColumn` 三层纪律 + 单独评审 |
| 旧版本读新库 | `source_channel='netease-session'` 被收敛为 null ⇒ 退回平台直试（与 gdstudio 值同性质的既有缺口，change-log 升级注意） |
| 门禁 | 七条全过；重点：renderer 无外部域名（QR 在 main 生成）、新 provider 不 import `@meting/core` |
| 协议演进风险 | 最小端点集 + 显式失败 + `pnpm probe:netease-auth` 复测入口 |

## 5. 回滚形状

- 纯新增 + 旁路扩展：① 撤 UI 区块与 `/api/netease-auth/*` 接线；② 撤 worker/服务扩展（缺省即旧行为）；③ music-import 的净增文件删除、`resolveTrackSource` 首段删除（无 session deps 即等于旧代码）。
- 数据侧：`remote_playlists/tracks` 中账号歌单行是常规行（用户可删/可留）；`source_channel='netease-session'` 的行在回滚后由客户端收敛为 null（可播性可能降级，不炸）。无不可逆迁移。

## 6. 测试与验证要点

**包内单测（music-import，stub fetch，环境无关）**
- `netease-session.test.ts`：QR 状态机（801/802/803/800 映射）；cookie 合并与 `site()` 后重设；错误映射（301/-201 → session_invalid；网络 → network）；weapi/eapi 选择逻辑；登出请求形状。
- `session-source.test.ts`（或并入 runner 测试）：取源链顺序（session → platform → gdstudio → failover）；六类结果 → 回退表的逐行走查；**对拍**：把 session 段摘掉（旧行为）时新用例须变红。
- 完整性判定：`freeTrialInfo` 样本 / 481,115 字节样本 / 正常完整样本 / durationMs 缺失样本，各有用例；常量依据注释指向 ADR-0043。
- likelist 映射：ids → 批量详情 → `RemoteTrack[]`（含时长/封面/fee→playable 映射或不映射）。

**desktop 侧**
- `pnpm typecheck` / `pnpm test` / `pnpm check:architecture` / `pnpm check:renderer` / `pnpm --filter @okashi/desktop build`。
- importService/worker 参数透传的静态复核 + 一次实机在线导入（夹具 playlist）。

**批 0 探针（`scripts/probe-netease-auth.mjs`，一次性 / 转正为 `pnpm probe:netease-auth`）**
- 无凭据：unikey / qr-check 一次 / account-get（未登录形状）/ token-refresh（错误形状）——冻结 eapi/weapi 选型。
- 有凭据（`--cookie`，用户提供）：account-get 登录形状；**v0 url + cookie 是否完整音源 / `freeTrialInfo` 是否存在**（A/B 方案裁决）；user/playlist 与 like/get 真数据形状。
- 产出写回 `research/`（追加一节「批 0 实测记录」）。

**实机验收（需用户配合 + 真实账号；涉及真实曲库时先用临时夹具或明确同意）**
- QR 登录 → 重启持久 → 退出清除；崩溃恢复行为（文件仍在 = 重新登录态）。
- 会员账号：fee=1 曲完整音源（时长比 ≈1）；非会员账号：不误判、显式回退。
- 我的歌单导入 / 我喜欢的音乐导入 → 搜索命中 / 播放（底栏标题正确）/ 歌词元信息 / 下载为本地。
- 未登录全量回归：匿名导入、播放、同步（public）逐字不变。

## 7. ADR / 文档修订清单（用户要求的「需要修订的决策」）

| 既有决策 | 冲突点 | 本任务处置 |
| --- | --- | --- |
| ADR-0041 决策 6「不做登录与 VIP」+ 留白「登录态与 VIP」 | 本任务正是该留白的兑现 | **ADR-0045 兑现（范围收窄）**：只做网易云、只读、用户自己的账号；ADR-0041 加修订注记 |
| ADR-0042 留白「多 provider 登录态/VIP」 | 部分兑现 | ADR-0045 记录「netease 部分已兑现；其余 provider 维持不做」；ADR-0042 加注记 |
| ADR-0043 备选表「用户自填 token / 用户登录」 | 结论是「不做凭据」 | **结论保持、范围澄清**：那条针对「外部平台歌单取源」；网易云自有账号登录是独立决策（ADR-0045）。ADR-0043 加注记 |
| ADR-0044 决策 1「不做用户凭据」 | 同上 | 同上：外部平台匿名链路维持不动；NETEASE 账号连接不影响该决策的适用面 |
| ADR-0038「不新增 package」 | 无冲突 | 能力落既有包，未违反 |
| ADR-0042 决策 6（缓存与曲库分离）/ 决策 8（手动同步） | 无冲突 | 完全复用 |

新增文档：`docs/adr/0045-netease-account-connection.md`（标题暂定「网易云账号连接：登录态取源与个人歌单」）；`CONTEXT.md` 词条（账号连接 / 登录态通道 / 账号歌单 / 我喜欢的音乐）；`docs/glossary.md` 实现术语（netease-session 通道 / 会话存储）；`change-log/0.48.0.md`。

## 8. 许可证注意事项（SPlayer-Next）

- **政策：不复制、不改编其代码**（AGPL-3.0 传染 + 本仓为打包分发形态）。仅借鉴接口事实（端点/参数/状态码/流程），实现注释注明信息来源。
- 评审检查项：新增的 `netease-session.ts` 与 ANON provider 注释须自述算法/端点出处；不得出现与 SPlayer-Next 雷同的实现结构/命名/注释。
- 若未来确需复制/改编：先记录义务（衍生作品 AGPL-3.0 + 源码披露 + 署名）并单独决策。

## 9. 用户决策（2026-10-16 **已确认：全部采用推荐项**）

1. **登录入口**：ImportView 单入口（账号区块在导入页，设置页不改）。
2. **QR 依赖**：接受新增 `qrcode-generator`（MIT/零依赖）——本任务唯一新增依赖。
3. **worker 传 cookie**：接受「workerData 内存传递」（同进程线程、不落盘、不日志）——Main 边界的唯一放宽点，写入 ADR-0045。
4. **个人歌单导入方式**：逐个手动导入 +「我喜欢的音乐」单独一行（不做一键批量）。
5. **退出登录后数据**：已导入的账号歌单/投影/缓存**保留**；likelist 同步时显式提示重新登录。
6. **失败分类面**：不新增 `SourceFailureReason` 枚举值，六类区分落在 detail 文案与 UI 提示（最小面）。
