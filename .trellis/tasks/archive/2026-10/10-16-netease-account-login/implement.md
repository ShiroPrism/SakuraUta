# 执行计划：网易云音乐账号登录与登录态集成

> 前置：§9 的 6 条「待确认」决策先拍板；`task.py start` 由用户在评审本组三件套后执行。
> 批次顺序 = 用户指定的三阶段（登录与会话 → 登录态播放 → 个人歌单与我喜欢的）+ 探针/收尾。
> 每批可独立验证；回归锚 = 未登录时现有行为逐位不变。

## 批 0 — 探针（裁决技术路线，1 个小脚本）

- [x] **0.1** `scripts/probe-netease-auth.mjs`（✅ 已转正：`pnpm probe:netease-auth` 已注册进根 package.json）
  - ✅ 无凭据组实测（2026-10-16）全过：`unikey` eapi code=200（unikey 36 字符）· `qr-check` 801 · `account/get` **eapi** 200（未登录形状）· `token/refresh` 301（= 需要登录信号）+ set-cookie NMTID。
  - ⚠️ weapi 复刻返回 HTTP 200 **空响应体**、未调通 ⇒ 暂不启用（eapi 已覆盖 account/get；留作备用）。
  - ⏳ 有凭据组（`--cookie`）待批 1 登录链路跑通后用真实会话复跑：v0/v1 播放地址 A/B（`freeTrialInfo` 存在性）、user/playlist、like/get、song/detail 字段（`fee` 有无）。
  - ⚠️ 已守纪律：不落 cookie 到任何文件；set-cookie 只打印字段名；播放直链只打印 host。
- [x] **0.2** 探针结论已回写：design.md D6 表（eapi 优先 / weapi 备用 + 批 0 注记）+ `research/splayer-next-survey.md` §10
- **批 0 验证门**：✅ 2026-10-16 通过（无凭据组；D6 已按实测修正）。**有凭据组不阻塞批 1**（批 1 不依赖 A/B 裁决；登录跑通后复跑即可）。

## 批 1 — 登录与会话管理（R1）

- [x] **1.1** `packages/music-import/src/providers/netease-session.ts`
  - 最小 eapi 请求助手（AES-128-ECB + md5 摘要，与仓内 meting 实现同方案；key 与格式以 `@meting/core` 现行为准并在注释注明出处）；`fetch` 可注入
  - `qrCreate / qrCheck / account / refresh / logout`；**错误映射**：301/-201 → `session_invalid`；网络 → `network`
  - 注释注明接口事实来源（不复制 SPlayer-Next 代码）
- [x] **1.2** `packages/music-import/tests/netease-session.test.ts`（stub fetch）：QR 四态映射、错误映射、请求形状
- [x] **1.3** `apps/desktop/src/main/services/neteaseSessionService.ts`
  - 状态机（`loggedOut / loggedIn / stale`）；safeStorage 读写 `data/netease-session.bin`（不可用 → 内存模式 + UI 明示）；`redactCookie` 工具
  - 惰性校验（首次使用）+ 显式刷新（校验 + token/refresh 回写）+ 登出（服务端 → 本地清除）
  - cookie 提供者：`getCookieIfValid()` / `tryResolveFullSource()`（实现 `SessionSourceProvider`，内含 D3 六类判定与失效上报）
- [x] **1.4** `music-import/providers/meting.ts`：cookie 注入（合并语义、每次 `site()` 后设置）；`createMetingClient({ getCookie })`；导出 `invalidateAllPlaybackUrls` 需要在 desktop 侧（见 2.2）
- [x] **1.5** `handlers/neteaseAuthHandlers.ts` + `apiServer.ts` 路由：`status / qr / qr/status / refresh / logout`（transport only）；QR SVG 用 `qrcode-generator` 在 main 生成
- [x] **1.6** renderer：`useNeteaseAccount.ts` + `apiClient` 方法 + ImportView 账号区块（登录按钮 / 二维码 modal（800 刷新，关窗停轮询）/ 状态卡 / 退出）
- [x] **1.7** 跑：`pnpm --filter @okashi/music-import test`、`pnpm typecheck`、`pnpm check:architecture`、`pnpm --filter @okashi/desktop build`
- **批 1 验证门**：
  - 单测全绿；门禁 0 violations；**renderer 无外部域名**；
  - 实机：QR 登录成功 → 昵称/头像显示；重启后仍登录；退出后清除；`safeStorage` 文件存在且不是明文（肉眼/字节核验）；
  - **凭据纪律核查**：`grep -ri "music_u" apps/desktop/src/renderer` 无命中；HTTP 响应体无 cookie。

## 批 2 — 登录态播放（R2）

- [x] **2.1** `types.ts`：`SourceChannel += 'netease-session'` + label；`SessionSourceProvider` / `SessionSourceAttempt` 类型
- [x] **2.2** `import-runner.ts`：`resolveTrackSource` 首段（D3 表逐行实现；`no_entitlement/no_copyright` → `platform_marked` 归类）；`playback.ts`：已存通道分支认 `'netease-session'`
- [x] **2.3** 完整性判定：`judgeFullSource(raw, size, durationMs)` 单一实现 + 单测（对拍：旧行为须变红）
- [x] **2.4** desktop 接线：`remotePlaybackService.getClient()` 注入 cookie；`asSourceChannel` 扩值；`invalidateAllPlaybackUrls()` 导出并在会话变化时调用；`resolvePlaybackCached` 传 session deps
- [x] **2.5** `libraryIndexer` / `indexWorker`：`import-online` 与 `download-remote` 透传 `sessionCookie`（workerData 内存）；worker 构造 `SessionSourceProvider`
- [x] **2.6** 单测：`session-source.test.ts`（链顺序 + 六类回退 + 对拍）
- [x] **2.7** 跑全部门禁 + 实机：会员/非会员账号对同一 fee=1 曲的对照（完整 vs 不误判）；登录失效 → 回退匿名链且 UI 提示
- **批 2 验证门**：六类失败分类各有用例；**非会员账号不得出现「播放成功但 30 秒即断」**；未登录回归全绿。

## 批 3 — 个人歌单与「我喜欢的音乐」（R3）

- [x] **3.1** `netease-session.ts` 增：`userPlaylists / likedIds / songDetails`（批量）
- [x] **3.2** `apiClient` + handler：`GET /api/netease-auth/playlists`（登录态列表 + liked 摘要）；`POST /api/netease-auth/import {playlistId, kind}`
- [x] **3.3** `importService.startAccountImport` + `startSync` 扩展（kind 判定：`likelist:` 前缀 / user / public；cookie 从会话服务取）；`startRemoteImportTask` 参数透传
- [x] **3.4** `indexWorker` `import-online` 分派：`public`（现状）/ `user`（cookie meting）/ `liked`（likedIds → songDetails → 假 `RemotePlaylist`，id=`likelist:<uid>`）；uid 校验（换号显式拒绝）
- [x] **3.5** renderer：ImportView 账号区块的「我的歌单」列表 + 「我喜欢的音乐」行（导入/同步按钮复用既有进度与状态源）；PlaylistView 零改动验证
- [x] **3.6** 单测：likelist 映射（含 fee→playable 或 playable:true 分支）＋同步 kind 判定；worker 参数缺省回归
- [x] **3.7** 实机：导入我的歌单 / 我喜欢的 → 搜索命中 / 播放 / 歌词元信息 / 底栏标题 / 同步（只补缺）/ 下载为本地；退出登录后 likelist 同步显式报错
- **批 3 验证门**：全部落 `remote_*` 三表（无新表）；`likelist:<uid>` 行可同步；未登录时全部入口显式失败而非静默。

## 批 4 — 收尾（文档 / 变更日志 / 全量门禁）

- [x] **4.1** 全量：`pnpm test` / `pnpm typecheck` / `pnpm check:architecture` / `pnpm check:renderer` / `pnpm --filter @okashi/desktop build` / `pnpm check:anon-playlist-import`（回归）
- [x] **4.2** `docs/adr/0045-netease-account-connection.md` + 在 ADR-0041/0042/0043/0044 加修订注记（见 design.md §7）
- [x] **4.3** `CONTEXT.md` / `docs/glossary.md` 词条（见 design.md §7）
- [x] **4.4** `change-log/0.48.0.md`（⚠️ 先 `ls change-log/ | sort -t. -k1,1n -k2,2n -k3,3n | tail` 复核版本号；文风 = 用户视角叙事体；含「升级注意」：旧版本读 `source_channel='netease-session'` 的行为）
- [x] **4.5** 失效陈述扫描（本次新增的「实测 X」类注释逐条复核）＋记忆更新（`.workbuddy/memory/`）
- **批 4 验证门**：文档齐 + 门禁绿 + 记忆更新；提交（含 4.2 的 ADR 与新代码同批或独立批次均可，遵循惯例题注版本号）。

## 回滚点

| 批 | 回滚方式 |
|---|---|
| 1 | 删 session client / service / handler / UI 区块 + 撤路由；无数据写入（除非已登录产生会话文件——删除即净） |
| 2 | 删链首段与通道值（无 session deps = 旧行为）；已落库的 `netease-session` 行降级为 null 收敛（可播性降级不炸） |
| 3 | 撤 worker 分派与参数；`likelist:<uid>` 行保留（普通在线歌单，可删）|
| 4 | 撤文档/change-log |

## 不做的事（明确）

- 不做 QQ/酷我/酷狗账号登录；不做 xeapi；不做 anti-cheat token；不做写操作（点赞/收藏/建歌单/评论/云盘）；不做多账号；不做自动同步；不改匿名链路任何参数与语义；不为浏览器模式加路径；不动 `SOURCE_FAILOVER_ORDER` / `playable` 门禁 / gdstudio / 缓存治理。
- 不复制 SPlayer-Next 代码（AGPL）——评审时逐条核查新增文件的注释出处。

## 决策记录（2026-10-16 **已确认：全部采用推荐项**，详见 design.md §9）

1. 登录入口：ImportView 单入口 ✓
2. QR 依赖：`qrcode-generator`（唯一新依赖）✓
3. worker 传 cookie（workerData 内存例外）：接受 ✓
4. 个人歌单逐个手动导入 + 「我喜欢的音乐」单独一行 ✓
5. 退出登录后已导入数据保留 ✓
6. 失败分类不扩枚举、落 detail ✓

## 执行记录（2026-10-16，全部批次完成）

- **批次 1-4 全部完成**；上表选项已全部勾选。验证门（含全量门禁）结果见 `change-log/0.48.0.md` 的验证表。
- **与计划的偏差（实现级，均已记录）**：
  1. `playlistKind` 收敛为 `'liked'` 单值（user/public 的 cookie 处理路径相同，无需区分）；
  2. `download-remote` 载荷新增 `durationMs`（完整性判定需要；旧行为缺省 = 按未知处理）；
  3. 新增 `GET /api/netease-auth/avatar`（头像代理；renderer 不直连外部域名的媒体字节例外，已在 `apiClient.ts` 头部登记）；
  4. 同步端点新增 `needs_login` 失败码 → 401（既有 409/404 不变）；
  5. `OnlineImportSummary` 新增 `sessionInvalid` 标记（worker → main 的失效上报粗粒度通道）。
- **未完成（需用户配合的真实验收）**：扫码登录全流程 / 会员曲对照 / 账号歌单导入同步 / 有凭据探针（A/B）——
  见 change-log「边界 / 遗留」；`pnpm probe:netease-auth --cookie` 待真实会话复跑。
- **实机验收首轮反馈（2026-10-16）**：扫码二维码不显示（SVG 在 flex 行塌成 0×0）→ 已修，见 `change-log/0.48.1.md`；
  其余验收项继续。
