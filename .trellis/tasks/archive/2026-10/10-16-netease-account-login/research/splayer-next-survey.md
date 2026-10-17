# SPlayer-Next 调研（网易云账号登录 / 会话 / 取源 / 个人歌单）

> 调研日期：2026-10-16（针对 `dev` 分支，最后提交 2026-10-15）
> 目的：为「网易云账号登录与登录态集成」提供**设计借鉴**与接口事实；本文是**事实记录**，不是可复制代码。
> ⚠️ 许可证边界见 §1：**禁止逐行移植**；借鉴的是接口路径 / 参数 / 状态码语义 / 流程形状。

## 1. 许可证与代码复用影响（先决结论）

- **SPlayer-Next 是 AGPL-3.0**（README + LICENSE，2026-05-16 添加）。要点：
  - 修改 / 分发必须以 AGPL-3.0 提供完整源代码；衍生作品同样 AGPL 并保留版权声明；
  - 商业使用需提供源代码与原项目链接；网络服务条款（§13）覆盖「通过网络提供修改版本」；
  - 本项目（okashi）是**打包分发的 Electron 桌面应用** ⇒ 若混入其代码，义务环会波及整个应用分发形态。
- **本任务政策（建议，写入 ADR-0045）**：
  1. **不复制、不改编 SPlayer-Next 任何代码**；仅记录接口事实（端点、参数、状态码、流程）。
  2. 实现若要参考代码级细节，优先查 **MIT/公共领域**的公开实现（如 `NeteaseCloudMusicApi` 的接口文档层），并在代码注释注明来源（与 `qq-anon.ts` / `kuwo-anon.ts` 的「算法出处注释」先例一致）。
  3. 若未来确需复制/改编：**先记录许可证义务**（AGPL-3.0 传染 + 源码披露 + 署名）并单独决策，不得默认混入。
- 参考先例：本仓 `remoteAudioCacheService.ts` 注释「抓取并发上限（与 SPlayer-Next 同量级）」——即「设计参数级借鉴」是被接受的形态。

## 2. 架构形状（供对比，不照搬）

```
electron/main/apis/netease/
├── core/           自研请求层（非 @meting/core）
│   ├── request.ts   按 crypto 模式装配请求：weapi / eapi / xeapi / linuxapi / 明文 api
│   ├── config.ts    域名、UA 表、CryptoMode、ENCRYPT_RESPONSE、SPECIAL_STATUS_CODES
│   ├── cookie.ts    cookie 对象 ⇄ 字符串；补全 _ntes_nuid/_ntes_nnid/WNMCID/deviceId…
│   ├── device.ts    deviceId / 匿名 MUSIC_A token
│   ├── xeapi.ts     新增的客户端加密（会话密钥经响应头 x-encr-ssid/x-encr-sskey 下发）
│   ├── checktoken.ts 易盾 anti-cheat token v3（写操作如点赞用；本任务只读——预计不需要）
│   └── request/response/types/option…
└── modules/        84 个端点模块（本任务只需要其中 ~8 个）
src/apis/login/netease.ts   renderer 侧登录适配器（QR 状态机映射）
src/apis/user/netease.ts    renderer 侧用户数据（歌单/喜欢/收藏…）
```

差异认知：SPlayer-Next 是**自研全量客户端**；本仓的既定路线是 `@meting/core` 唯一引用点（ADR-0041）。我们**只做最小子集**（见本仓 design.md D8）。

## 3. 扫码登录流程（`src/apis/login/netease.ts` + `modules/login_qr_*.ts`）

1. **取 key**：`POST /api/login/qrcode/unikey`，参数 `{type: 3}`（crypto：默认 eapi）。
   - 响应里取 `data.unikey`。
2. **二维码内容**：`https://music.163.com/login?codekey=<key>`（纯字符串，需本地渲染成 QR 图）。
3. **轮询**：`POST /api/login/qrcode/client/login`，参数 `{key, type: 3}`（eapi）。
   - 状态码：`800` 已过期 / `801` 待扫码 / `802` 已扫码待确认 / `803` 已确认。
   - `803` 时**响应 set-cookie 里带 `MUSIC_U`**（SPlayer 把 `result.cookie` 数组 join 成串）。
4. 轮询节奏（SPlayer renderer 侧）：由 UI 适配器驱动（`QrLoginAdapter.check`），典型 1–2s 一次、过期刷新。
5. 登录态查询：`POST /api/w/nuser/account/get`（**weapi**）→ `{code:200, account:{id, anonimous?}, profile:{userId,nickname,avatarUrl,backgroundUrl,vipType,signature…}}`。
   - ⚠️ 判「未登录」的关键：`account.anonimous === true` 或没有有效 profile（SPlayer 显式处理——匿名账号会返回 account 壳）。
6. **续期**：`POST /api/login/token/refresh`（默认 eapi）→ 200 且响应 cookie 含 `MUSIC_U=` ⇒ 服务端实际下发了新 cookie（SPlayer 用正则判定）。
7. **登出**：`POST /api/logout`（默认 eapi）——只打断**服务端** session；本地 cookie 由客户端自行清除。

## 4. Cookie / 会话处理（`core/request.ts` + `core/cookie.ts`）

- 每次请求前「补全 cookie」：`__remember_me`、`ntes_kaola_ad`、`_ntes_nuid`、`_ntes_nnid`、`WNMCID`、`WEVNSM`、`osver`、`deviceId`、`os`、`channel`、`appver`；有 `MUSIC_U` 则带上；无 `MUSIC_U` 时附匿名 `MUSIC_A`。
- **响应 set-cookie 回写**：收集 `getSetCookie()`（含 `NMTID` 提取），由主进程对「SESSION_MUTATING」类请求自动写回持久层（SPlayer 落 SQLite）。
- `__csrf` cookie 是 **weapi 的必要输入**（`csrf_token` 参数来源），登录后由服务端下发。
- eapi 额外要求：请求体 `data.header` 内嵌 `MUSIC_U`/`MUSIC_A`/`NMTID`/`requestId`/设备族字段；响应若 `e_r` 加密需解密（本仓 meting 的 eapi 不启用响应加密，保持简单）。
- **失效信号**：状态码 `301` / `-201`（「需要登录」）；`SPECIAL_STATUS_CODES` 里另有若干特殊码被归并为 200（如无版权 400 系业务码，SPlayer 放行给上层判断）。
- **本仓差异**：`@meting/core` 每次调用先 `site(platform)`，会**重置 header（含 Cookie）**；`meting.cookie()` 是**整体覆盖**语义。⇒ 我们的注入必须在每次 `site()` 之后、以「默认 cookie + 登录 cookie 合并」的形式设置（见本仓 design.md D9）。

## 5. 播放地址（`modules/song_url.ts`）——本任务的核心参照

- 端点：`POST /api/song/enhance/player/url/v1`（v1），参数：
  - `ids`：`"[123]"`（单曲数组；多个逗号分隔）
  - `level`：`standard|exhigh|lossless|hires|jyeffect|sky|jymaster`（默认 `exhigh`=320k）
  - `encodeType: "flac"`
  - （`sky` 追加 `immerseType`；`vivid` 走特殊分支）
- **crypto：SPlayer 用 `xeapi`**（较新的客户端加密，密钥握手较重）。⚠️ 这提示「v1 端点在新协议下可能要求更强加密」——但我方**不必照搬**：
  - 本仓 meting 现用的 **eapi v0 端点**（`/api/song/enhance/player/url`）已有可用基线；
  - 是否「带 cookie 的 v0/eapi 就能给登录用户完整音源」= **实现期探针**（本仓 design.md 批 0）；
  - 备选 B：自实现 v1 + eapi（公开实现如 NeteaseCloudMusicApi 的 `song_url_v1` 即 eapi——待实现期核实）；不要直接上 xeapi（成本高、维护面大）。
- **响应的判定字段（极重要）**：
  - `url == null` ⇒ VIP / 版权未开放（无源）；
  - **`freeTrialInfo != null` ⇒ 只有 30 秒试听片段**（这是比字节数指纹更直接的信号）；
  - 响应 `data[0]` 还带 `br`、`level`、`fee`、`size` 等。
- ⚠️ 本仓 `@meting/core` 的 `url()` 会把响应解码压成 `{url,size,br}`，但 **`meting.raw` 仍保留原始 JSON**（与 playlist/search 读 raw 同法）⇒ 可直接读 `freeTrialInfo`/`fee`/`code`。此为「A 方案」的技术支点。

## 6. 用户歌单 / 我喜欢（`modules/user_playlist.ts` / `likelist.ts` / `src/apis/user/netease.ts`）

- 歌单列表：`POST /api/user/playlist`，`{uid, limit, offset, includeVideo}`（**weapi**）；响应 `{code, playlist:[{id,name,coverImgUrl,trackCount,subscribed,…}]}`（`subscribed=true` = 收藏的，false = 自己创建的）。
- 喜欢列表：`POST /api/song/like/get`，`{uid}`（默认 eapi）；响应 `{code, ids: number[], checkPoint}` —— **只有 id**，需另取详情。
- 喜欢列表 → 歌曲详情：SPlayer 走 `song_detail` / `song_detail` + `user_record` 等模块拼装（renderer 侧 `fetchLikelist` 只取 id；展示与播放走统一 song 模型）。
- 播放列表详情（曲目列表）：`playlist/detail` / `v6`（本仓 meting 的 `playlist()` 已覆盖 `/api/v6/playlist/detail`，可复用）。
- 分页：SPlayer `fetchAllPages` 以 50/页翻到底（`hasMore` 或长度 < size 终止）。
- 其他用户数据（收藏专辑/歌手/等级）**本任务不需要**。

## 7. 与 xeapi 有关的风险记录

- SPlayer 近两个月连续提交集中在：`fix: 修复登录状态与歌单同步并更新接口兼容`、`feat: 添加 xeapi 支持，优化相关接口和加密逻辑`、`fix: 修复收藏请求凭据与无音源歌曲自动跳过`。
- 含义：**网易云协议在 2026 年仍在演进**（我们已知 ADR-0011「逆向接口腐烂是常态」）。本任务策略：
  1. 只用**最小端点集**，全部有显式失败分类；
  2. 加密优先 eapi（与仓内 meting 同源），weapi 仅按需（account/user_playlist 两端点 SPlayer 实证用 weapi）；
  3. 探针前置（批 0），协议不适用时**显式失败**而不是静默降级；
  4. 不做 xeapi（成本/维护面不匹配；如未来 v1 必需再单独决策）。

## 8. 由此得到的「设计借鉴清单」（进入本仓 design.md 的条目）

| # | 借鉴点 | 落点 |
| --- | --- | --- |
| L1 | QR 四态状态机（800/801/802/803）+ `codekey` 内容格式 + `type:3` | music-import session client |
| L2 | 登录态判定 = account/get（注意 `anonimous` 匿名壳） | session service |
| L3 | 续期 = token/refresh + 响应 cookie 里检 `MUSIC_U=` | session service |
| L4 | set-cookie 回写纪律（服务端每次下发的新 cookie 必须写回持久层，否则续期与 csrf 会丢） | session service |
| L5 | 播放判定字段：`freeTrialInfo` / `url==null` | 完整性判定（本仓新增，四路交叉的 URL 级信号） |
| L6 | 喜欢列表只有 id、要二次取详情；歌单列表分页与 `subscribed` 标记 | 个人歌单数据流 |
| L7 | 最小端点加密选型（eapi 默认 / weapi 按端点） | design.md D6 |
| L8 | 「无音源歌曲自动跳过」= 逐曲降级不炸整单（与本仓 best-effort 在线导入同构） | 沿用本仓既有语义，不新增 |

## 9. 未决/待探针（实现期验证，别在规划期假装已知）

1. **带 cookie 的 meting v0 url 是否返回完整音源**（会员账号）→ 决定 A/B 方案取舍；
2. v0/eapi 响应里 `freeTrialInfo` 是否稳定存在（不存在时退字节指纹）；
3. account/user_playlist 两端点 eapi 是否可用（SPlayer 用 weapi；若 eapi 不通则加 weapi 实现，约 60 行）；
4. likelist 批量详情的最佳端点（`/api/v3/song/detail` 批量 vs `/api/song/detail`）；
5. QR `type:3` 的语义（PC 扫码）在 web 端是否同样可用（SPlayer 为 Electron 桌面，与我们同形态，风险低）。

## 10. 批 0 实测记录（本仓，2026-10-16）

探针：`scripts/probe-netease-auth.mjs`（入口 `pnpm probe:netease-auth`），无凭据组：

| 检查 | 结果 | 结论 |
| --- | --- | --- |
| `unikey`（eapi 自实现） | ✅ code=200，unikey 36 字符 | **自实现 eapi 一次通过**（AES-128-ECB + md5 摘要形状正确） |
| `qr-check`（eapi） | ✅ code=801（待扫码） | 轮询端点与四态语义可用 |
| `account/get`（eapi） | ✅ code=200（无 account/profile = 未登录形状） | **eapi 覆盖该端点** ⇒ 不必依 SPlayer 走 weapi |
| `account/get`（weapi 复刻） | ⚠️ HTTP 200 但**空响应体** | weapi 复刻未调通；因 eapi 已可用，**暂不启用、留作备用** |
| `token/refresh`（eapi，无凭据） | code=**301** + set-cookie `NMTID` | **301 = 需要登录的信号**（失效识别锚点确认） |

**选型冻结**：**eapi 优先、weapi 备用**——仅当批 1/3 实测 `user/playlist` 等端点在 eapi 下不通时再回头调 weapi（届时需对照实验，见 §9-3）。

**仍待真实会话（批 1 登录链路跑通后复跑 `--cookie`）**：v0 vs v1 播放地址 A/B（含 `freeTrialInfo` 存在性）、凭据下的 account 形状、user/playlist、like/get、song/detail 的字段（`fee` 有无）。

> 探针纪律复述：不落 cookie 到任何文件；set-cookie 只打印字段名；播放直链只打印 host。NODE_TLS_REJECT_UNAUTHORIZED=0 由运行环境注入（沙箱代理），属预期。
