# ADR-0045: 网易云账号连接——登录态取源与个人歌单（凭据方案的范围收窄重开）

- 状态：已接受（2026-10-16）
- 相关：ADR-0041（**兑现**其决策 6「不做登录与 VIP」的留白）· ADR-0042（**兑现**其「多 provider 登录态/VIP」留白——仅 netease 部分）· ADR-0043 / ADR-0044（凭据否决**结论保持、适用面收窄**：那两条针对「外部平台歌单阅读」，本 ADR 针对「用户自有网易云账号」）· ADR-0038（四条边界）· ADR-0011（失败显式）· ADR-0030（命名与迁移纪律）· ADR-0033（译文/展示纪律不受影响）

## 背景

用户提出：**可选**地连接自己的网易云账号——① 播放 / 导入优先用登录态取源，尽可能用上自己的会员权益；② 读取「我创建 / 收藏的歌单」与「我喜欢的音乐」，接入现有在线歌单体系并支持手动同步。

此前的相关决策全部是**否决**：

| 决策 | 原文结论 | 适用面 |
| --- | --- | --- |
| ADR-0041 决策 6 | 「不做登录与 VIP」 | MVP 范围声明（**留白**：登录态与 VIP） |
| ADR-0042 留白 | 「多 provider 登录态/VIP」后续另立决策 | 明确留给将来 |
| ADR-0043 备选 | 否决「用户自填各平台 token / 用户登录」 | **外部平台取源**（kugou/tencent 直链） |
| ADR-0044 决策 1 | 「不做用户凭据」 | **外部平台歌单阅读**（实测匿名可读 ⇒ 无需凭据） |

即：**历史否决都针对「外部平台凭据」与「为取源引入 token」**；本次是**用户自有网易云账号**的独立需求，且目标不同（个人数据 + 会员权益，而非替代匿名取源）。故本 ADR 是「范围收窄地重开」，不是对 0043/0044 推理链的翻转——那两条的结论在其适用面内继续成立。

## 决策

### 1. 凭据范围收窄：只做「网易云 · 用户自有账号 · 只读」

- 登录只服务两个目标：**登录态取源**（含会员权益）与**个人歌单 / 我喜欢的音乐**。
- **不做**：外部平台（QQ / 酷我 / 酷狗）账号登录（ADR-0044 结论保持）；任何写操作（点赞 / 收藏 / 建歌单 / 评论 / 云盘）；多账号切换。
- 未登录是一等状态：匿名导入、换源、缓存、播放全部**逐字不变**（登录态取源段在无会话时整体跳过、零网络开销）。

### 2. 凭据只进 Main；持久化用 `safeStorage`，且不降级明文

- 会话状态唯一所有者 = `main/services/neteaseSessionService.ts`；`/api/netease-auth/*` 响应**永不含 cookie**。
- 持久化：`data/netease-session.bin` = `safeStorage.encryptString({cookie, profile, savedAt})`；`isEncryptionAvailable()=false` 时**不写明文**，会话仅本次运行（UI 明示 `storage: 'memory'`）。
- 日志纪律：cookie 值不落任何日志 / 错误消息（`neteaseSessionCodec.redactCookie` 供脱敏；错误消息只含状态码与操作名）。
- **唯一放宽点（显式记录）**：`import-online` 的取源发生在 **worker 内**，会话 cookie 经 `workerData` **内存传递**（worker_thread 属 main 进程；不落盘、不日志、任务结束即弃）。若不允许此例外，在线导入将无法使用登录态（只能退回匿名链）——功能缩水，故接受。
- QR 二维码内容含平台域名，**由 main 渲染成 SVG** 下发（renderer 只显示图像、零外部域名——同时满足 `renderer-no-external-music-domains` 门禁）。

### 3. 登录态取源 = 新解析通道 `'netease-session'`，插在取源链**最前**

- `SourceChannel` 增第三值（`platform` / `gdstudio` / `netease-session`）；落 `remote_tracks.source_channel`（TEXT 列，**无 schema 变更**）。
- 顺序是决策：登录态段 → 原平台直试 → gdstudio → 换源。既有三段语义与顺序**不动**。
- **六类结果区分**（完整 / 试听片段 / 无权限 / 下架 / 登录失效 / 网络失败）与逐类回退：

| 结果 | 判定信号 | 回退 | 归类副作用 |
| --- | --- | --- | --- |
| 完整音源 | 过完整性闸门 | 直接使用 | — |
| 试听片段 | `freeTrialInfo` 非空 / 字节·时长指纹 | 继续既有链 | `platform_marked`（根因保留） |
| 无权限（url 空） | — | 继续既有链 | `platform_marked` |
| 下架 / 无版权 | `data[0].code=404` | 继续既有链 | `platform_marked` |
| 登录失效 | 301 / -201 | 继续既有链（匿名仍可用） | 标记会话 stale（提示重登） |
| 网络失败 | fetch 异常 | 继续既有链 | **不重试登录态**（一次即过） |

- **完整性闸门是硬约束**（「不得把试听片段误判为完整播放成功」）：`completeness.ts` 单一实现——`freeTrialInfo` 优先，字节/时长指纹兜底（ADR-0043 实测常量 481,115B/30s/128kbps），信号缺失按「未取到」处理（宁严勿宽；从严的代价只是回退既有链）。
- 播放期**沿用 `source_channel`**（含新值）：`resolvePlaybackUrl` 的已存通道分支与 `resolveTrackSource` 全链都认 `'netease-session'`。**ADR-0050（2026-10-23）** 已移除「下载为本地」，该通道只服务在线播放与导入。
- ⚠️ **升级注意**：旧版本软件读新库时 `source_channel='netease-session'` 会被收敛为 `null` ⇒ 退回平台直试（可能只播 30 秒）。与 `gdstudio` 值同性质的**既有前向兼容缺口**，不单独修。

### 4. 协议实现：最小 eapi 端点集；**不做 xeapi、不做 anti-cheat token**

- 落位 `packages/music-import/src/providers/netease-session.ts`（纯 Node、fetch 可注入；**不得 import `@meting/core`**）。
- 端点集（全部已过批 0 探针的无凭据验证；有凭据组待实机复跑）：
  `login/qrcode/unikey`（type=3）· `login/qrcode/client/login`（四态 800/801/802/803）· `w/nuser/account/get` · `login/token/refresh` · `logout` · `user/playlist` · `song/like/get` · `v3/song/detail`。
- 加密：**eapi 优先、weapi 备用**（批 0 实证 eapi 覆盖 account/get；weapi 复刻未调通、暂不启用）。播放地址走 A 方案：`@meting/core` 的 v0 url + cookie 注入 + 从 `meting.raw` 读 `freeTrialInfo`（备选 B：自实现 v1）。
- 自实现纪律：只借鉴**接口事实**（路径 / 参数 / 状态码 / 流程形状）；参考项目 SPlayer-Next 为 **AGPL-3.0**，**禁止逐行移植其代码**（注释自述出处；如需复制须先记录 AGPL 义务并单独决策）。

### 5. 个人歌单完全复用在线歌单体系（零新表零迁移）

- 「我喜欢的音乐」= 合成 id **`likelist:<uid>`**（`remote_playlists.external_playlist_id` 天然容纳；uid 持久化 ⇒ 换号可显式拒绝，防把 A 的歌单同步成 B 的数据）。
- 导入 / 同步走既有 `import-online`（worker 内分派：`liked` → `likedIds` + 批量详情构造合成歌单；其余 = `meting.playlist(id)`，登录时带 cookie ⇒ 私密歌单可读）。
- 同步沿用既有语义（`knownLyrics` 只补缺、成员收敛、孤儿清理）；likelist 同步要求登录且 uid 一致，否则 401 + 文案。
- 退出登录后**已导入数据保留**（用户资产）；likelist 再次同步显式提示登录。

### 6. 依赖与 UI

- 新增唯一依赖：`qrcode-generator`（MIT、零运行时依赖）——QR 在 main 生成 SVG。
- 登录入口：**在线歌单页的「添加在线歌单」弹窗**（状态 / 扫码 / 我的歌单 / 我喜欢的音乐）；PlaylistView 复用既有「同步」按钮；设置页不改。入口收敛见 ADR-0046。

## 后果

**正面**：会员曲可得完整音源（不再只依赖 gdstudio 第三方通道）；个人歌单进既有搜索/播放/缓存链路（零新数据源）；成本可控（1 个新依赖、0 schema 迁移、无新 IPC/新 package）。

**代价 / 风险**：凭据存储与失效维护进入维护面（safeStorage、续期、stale 状态机）；协议演进风险（xeapi 等）随时可能要求重新评估；「凭据不做」的纪律此后须靠本 ADR 的**范围界定**防外溢（外部平台仍不做）。

## 被否决的备选

| 备选 | 否决理由 |
| --- | --- |
| 实现 xeapi / anti-cheat token | 成本与维护面不匹配；只读场景 eapi 已验证可用；如未来 v1 必需再单独决策 |
| 新建 `@okashi/netease` package | ADR-0038 明确不做新 package；能力落 `music-import` provider 层足够 |
| main 内自建第二套 meting 请求 | 违反 provider 单一实现（ADR-0041 决策 2） |
| cookie 明文 / 存 settings.json / localStorage | 用户显式禁止；safeStorage 不可用时宁可不持久化 |
| worker 不传会话（只在 main 用登录态） | 在线导入将退回匿名链——与「登录态优先」直接冲突 |
| 把 content 交 renderer 自行渲染 QR | 命中 `renderer-no-external-music-domains` 且把外部域名带进 renderer |

## 遗留

- **有凭据探针待复跑**：v0 vs v1 播放地址 A/B、`user/playlist` 等端点在真实会话下的形状（`pnpm probe:netease-auth --cookie`）。
- 失效信号从 worker → main 目前走 `OnlineImportSummary.sessionInvalid` 粗粒度标记；更细的逐曲失效归因留待有需要时。
- 会员信息仅 `vipType` 粗映射展示；如需更细（成长值 / 各等级）再评估。

## 修订记录

### 2026-10-22：`playable=false` 的播放期语义

`playable=false` 是导入期受限标记，不得作为播放期绝对不可播判据；登录态运行时取源为裁决点。

### 2026-11-29：账号连接常驻设置页以服务 `.suta` 网易云外链（ADR-0080）

ADR-0080 将「在线歌单」收口为默认隐藏，并在 `设置 → 媒体库` 的「外链音源与在线服务」区块常驻暴露「网易云账号连接」（复用同一 `neteaseSessionService` 与扫码登录弹窗），使 `.suta` 网易云外链音源在关闭在线歌单时仍可使用个人会员权益播放。
