# ADR-0043: 远程曲目取源腿——试听片段的识别、gdstudio 独立腿与换源修正

- 状态：已接受（2026-10-06）
- 相关：ADR-0042（本 ADR 修订其决策 5 的播放直链解析部分与「多 provider 登录态」留白）· ADR-0041（provider 层单一实现、换源顺序）· ADR-0011（逆向接口腐烂视为常态，失败必须显式上报）· ADR-0038（四条边界）· ADR-0030（schema 命名）

## 背景

用户报三个问题：① 在线歌单导入过程中`歌词已收 / 无歌词 / 取源失败`三个实时数字不更新；② 已导入歌单中名为 `Peaky Peaky` 的曲目完全播放不了；③ 导入很慢，并询问能否让用户填各平台 token、以及 Apple Music / Spotify 是否可行。

调查（全部为2026-10-06 实测，方法学见下）推翻了三条原本以为成立的前提。

### 发现 1：VIP 曲的直链是「试听片段」，不是完整音源

本仓 `resolveTrackSource` 在 `playable === true` 时直试原平台，否则直接进入换源。`Peaky Peaky`（`external_id=2057797337`）在库中为 `playable=0 / unplayable_reason='vip'`。

原判断是「门禁方向错了，40 首的直链其实 HTTP 200 可播」。**该判断错误。** 实测：

| 组 | 样本 | `Content-Length` | 实测时长 | 时长比 |
|---|---|---|---|---|
| `fee=1`（VIP） | **40/40 全量** | **恒定 481,115 字节** | **恒定 30.000秒** / 128kbps | 0.10–0.17 |
| `fee=0`（免费） | 33 首（按时长分5 层抽样） | 12.4–14.4 MB，**互不相同** | 与库内 `duration_ms` 吻合 | 0.9998–1.0000 |

即：网易云对 `fee=1` 曲返回 **恒定 30 秒试听片段**，对 `fee=0` 曲返回完整曲目。**`playable=0` 门禁方向是正确的**，此前建议「放开门禁」已撤回。若按该建议改，这 40 首会各播 30 秒即断。

第三重独立证据（不依赖字节数）：CDN 路径族差异 —— VIP 走 `jd-musicrep-ts`（试听代理），免费曲与 gdstudio 走 `jdymusic`（完整音乐）。

⚠️ **由此得到一条可复用的判定规则**（musicdl 亦独立持有同一条，见下）：`file_size × 8 < 320000 × duration` 即为截断片段。仅看 HTTP 200 会把30 秒试听判成可播 —— 这正是本次事故的根因。

### 发现 2：换源三条腿全部失效，且故障被伪装成「搜不到」

`SOURCE_FAILOVER_ORDER = ['kuwo','tencent','kugou']`（`packages/music-import/src/import-runner.ts:80`）实测：

| 平台 | 状态 | 机理 |
|---|---|---|
| `kuwo` | **整平台不可用** | Meting 硬编码 2021-06-10 的 cookie（`kw_token=3E7JFQ7MRPL`），任何 keyword 返回 `{"success":false,"message":"The request is illegal!"}`。**不抛异常**，被 `cleanData` 洗成 `[]` → 表现为「未命中」 |
| `tencent` | **端点已死** | `c.y.qq.com/soso/fcgi-bin/client_search_cp` 对匿名请求返回 **HTTP 500 空 body、耗时约 5.2 秒**；20/20 次全部 500 |
| `kugou` | 搜索可用但无直链 | VIP 曲直链为空（需 cookie 的 `t` + `KugooID`） |

`tencent` 的代价是**每首白等约 5.2 秒**：库内 40 首不可播曲 × 5.2s ≈ **208 秒**，占 420 首导入总耗时约 **50%**，且实测 8/8 全空、**0 次命中过**。

### 发现 3：导入慢的两个真实来源（与节流直觉相反）

实测 420 首端到端 ≈ **7.0 分钟**（两点线性分解：可播 ≈543 ms/首、不可播 ≈ 5324 ms/首）：

| 浪费项 | 量级 | 占比 |
|---|---|---|
| `tencent` 死端点白等（40 × 5.2s） | ~208 s | **50%** |
| 250 ms 串行节流对 828 次 netease 请求的空等（真实 RTT 仅 48–59 ms） | ~167 s | **40%** |
| 真正的信息获取（828 次 netease × ~50 ms） | ~41 s | 10% |

关于节流：`METING_MIN_INTERVAL_MS = 250` 的**动机在代码注释、ADR 与 `git log` 中均无记录**。实测平台并不限流 —— 8 路并发 0 拒绝、20 req/s 高频探测 0 错误且延迟无退化。`tencent` 更是**并发完全不伸缩**（N=1 与 N=8 均为约 5.1 秒，属服务端固定延迟）。

同时更正一处此前记录：`importService.ts:314-316` 走`scheduleRemotePostImportConverge`，传 `includeBackfill: false`（`libraryIndexer.ts:691`），故导入后链**是 `reproject → enrich`，不含 backfill**。

### 发现 4：gdstudio 的能力边界（用户提供的候选）

`https://music-api.gdstudio.xyz/api.php`（源自独立项目 `musicdl` 的 L3 回退之一，非本仓引入）。

**有效的部分**：对 `fee=1` VIP 曲返回**完整 FLAC**（两次独立验证 6/6 与 19/19，时长比 1.0000，766–1142 kbps）；`types=search`/`url`/`pic`/`lyric` 均可用且返回真实内容；`pic` 已验证为真 PNG。

**必须一并接受的部分**：

1. **只支持 `source=netease`**。`kuwo`/`tencent`/`kugou`/`apple`/`spotify`/`ytmusic`/`tidal` 等全部 **400 不支持** ⇒ **它替代不了换源**，只补 netease 一条腿。
2. **约 15% 随机 503**（60 次 url 采样率 15.0%，12 次 search 采样率 16.7%），**散落分布**、请求更密时比率不上升 ⇒ 不是频率限制，而是上游随机故障。
3. **不存在限流**。全程100+ 次请求 **0 个 `X-RateLimit-*` / `Retry-After` 头、0 次 429**。「5 分钟 50 次」出自第三方 README（另一处写 60），服务方页面无此数字。
4. 单次约 1.6 s（Meting 约 0.07 s），**慢约 20 倍**。
5. 主体为**个人自建**（PHP + nginx + Cloudflare，`music.gdstudio.xyz` 当前 TLS 握手失败）。服务方声明「严禁下载、传播或商用」，且建独立域名的动因是「有 repo 未经本人许可调用我站API」。
6. `Content-Type` 会撒谎（FLAC 报 `audio/mpeg`、404 报 `image/jpg` 而 body 是 JSON）⇒ **必须看魔数**。
7. `types=playlist`（未文档化）可用，`fee` 与本仓库内 VIP 判定 **420/420 一致**；但 2/5 歌单返回空，**不可作唯一数据源**。

### 发现 5：酷我存在免登录的完整音源端点

Meting 所用的 kuwo 接口已死，但另有一对**完全不同的端点**免登录可用（三个独立项目指向同一答案）：

- 搜索：`search.kuwo.cn/r.s`
- 直链：`mobi.kuwo.cn/mobi.s` + `type=convert_url_with_sign`

实测 **56/56 rid 全量下载全部是完整曲目**（字节互不相同，492 KB–8.1 MB，时长比 1.0000–1.0240），并可产出完整 `mflac`。

**但拦路虎是匹配而非片段**：库内 20 首 VIP 全为日文 Vocaloid 曲，酷我基本搜不到正片 —— `比較症候群` 库内 127 s，酷我返回的是 285 s 的另一首（素人翻唱）。仅中日英主流曲能准确命中。

同时发现 `isTrackMatch` 假阳性偏宽：双向 `includes` 使**同曲不同歌手会误命中**（`Artist` vs `OtherArtist` 为 true），且任一侧艺人缺失即放行。假阳性面包括副歌串、翻唱 tag、`【shsk】` 前缀等。换源越可靠，该风险越危险。

### 发现 6：musicdl 的 30 站回退链是同一问题的 30 种包装（否决移植的关键）

对 `musicdl@2.14.0` 的回退链实测：`api.bugpk.com` 与 `musicapi.haitangw.net` 声称 `"quality":"FLAC 无损"`、`"duration":"4分21秒"`，但返回 URL 为 `.mp3` 且 `size=0.69 MB`（⇒ 21 kbps）。下载并解析 MP3 帧：**721,023 字节、128 kbps、45.1 秒**（完整曲目 261 秒）—— **仍是截断片段，只是换了个域名包装**。

抽样 7 站中：`api.manshuo.ink` 连接失败、`api.rxtool.top` 404、`api.xcvts.cn` 返回「接口不存在」、`metings.qjqq.cn` 返回 HTML 而非 JSON。

musicdl 自身持有发现 1 的同一条启发式（`netease.py:84`：`file_size × 8 < 320000 × duration` 判为无效）⇒ **它早已知道这批站给的是片段**，其 30 站链在本场景下产不出有效结果。

许可事实：LICENSE 为 **PolyForm Noncommercial 1.0.0**，允许个人非商业、允许修改、许可文本无语言限定（Python→TS 移植落在 `LICENSE:27` "new works based on the software" 内），且**无「不得用于竞争服务」条款**。但 `README.md:85` 声明「Redistribution, resale, or bundling of this software (**or any derivative packaged distribution**) without explicit permission is strictly prohibited」（与 LICENSE 授予的分发权冲突），`README.md:86` 声明「Use of this software to circumvent paywalls, DRM, licensing restrictions, or other access controls is strictly prohibited」—— 精确覆盖本场景。本仓为**打包分发的 Electron 应用**。

另：798 个 fork 中无一为 JS/TS；仓库无测试、无 CI（仅 2 个 issue 管理 workflow）；依赖 `pickle`（Node 无对应）。

### 发现 7：Apple Music / Spotify 免登录不可行

gdstudio 对 `apple`/`spotify`/`itunes`/`youtube`/`ytmusic`/`tidal`/`qobuz`/`deezer`/`ximalaya` 全部 **400**（含直接传Apple/Spotify 链接作 `id`），**连元数据都读不到** ⇒ 「读 Apple 歌单再换源」经 gdstudio 不成立。

Apple 侧免登录三条路实测均不通：`api.music.apple.com/v1/catalog/.../playlists/...` → **401**；`music.apple.com/cn/playlist/pl.xxx` → **404**；`embed.music.apple.com/playlist/pl.xxx` → JS 空壳（2 KB，无数据）。唯一可行路径是抓 `music.apple.com/assets/index~*.js` 内嵌 developer token 调 `amp-api`（实测可读 98 首 + 封面），依赖 Apple bundle 结构。`itunes.apple.com/lookup` 可免token 读**单曲**元数据（字段齐全），但**不认 `pl.` 歌单**。

Spotify 官方 Web API 本身不提供音频（仅 30 秒 `preview_url`）；唯一活跃非官方实现 librespot 强制 Premium 且是播放端而非下载器。

## 决策

### 决策 1：`playable` 门禁保持不变，但 `unplayable_reason` 的语义必须改写

`vip` 从「取不到音源」更正为「**原平台只能提供试听片段，需换完整音源**」。二者是不同的东西：前者是「无源」，后者是「有源但不是完整音源」。此更正是必要的 —— 混淆二者会让未来读者误以为门禁是过度保守。

`CONTEXT.md` 相应新增「试听片段（Preview Clip）」词条。

### 决策 2：新增 gdstudio 作为**独立取源腿**，仅在 `playable=0` 时进入

位置：`resolveTrackSource` 中，原平台不可播时**先试 gdstudio**（`source=netease` + netease `external_id`），成功即落 `source_provider='gdstudio'`；失败再走现有换源。

选择「独立腿」而非「换源顺序里的一环」的理由：换源是**跨平台撞库**（需搜索 + 匹配），而 gdstudio 是**同一平台换解析通道**（无需搜索，直接用已有 `external_id`）——两者语义不同，混为一谈会让 `isTrackMatch` 的假阳性风险扩散到唯一可靠的腿上。

**降级与可依赖性约束**（因该服务为个人自建、约 15% 随机 503、无 SLA）：

1. 503 / 网络失败**只重试，且重试次数有上限**（不无限重试）；
2. `source_provider` 必须落库并展示，**失败必须显式上报**（ADR-0011 要求）—— 不得静默换源掩盖gdstudio 的失败；
3. **不得**因 gdstudio 失败而回退到「30 秒试听片段」当作成功 —— 试听片段**不算**成功取源。

### 决策 3：换源修正 —— kuwo 换新端点、tencent 摘除、收紧匹配

1. **tencent 从 `SOURCE_FAILOVER_ORDER` 摘除**：端点对匿名请求已 HTTP 500、8/8 全空、0 次命中，每首白等 5.2 s。摘除**不改变 `sourceFailed` 语义**（本轮它一次都没成功过）。
2. **kuwo 换用 `search.kuwo.cn/r.s` + `mobi.kuwo.cn/mobi.s`**：实测 56/56 完整曲目，优于 gdstudio（无随机 503）。作为**非日文曲**兜底保留。
3. **收紧 `isTrackMatch` 假阳性**：任一侧艺人缺失不再直接放行；艺人比较不再用裸 `includes`。
4. **明确记录换源的能力边界**：对日文 Vocaloid 曲，换源实际价值接近零（匹配不上正片）。这不影响保留它的决定（对中日英主流曲有效），但必须让未来读者知道它救不了什么。

### 决策 4：导入提速 —— 摘 tencent + 拆 250 ms 节流

1. 摘除 tencent（见决策 3）。
2. 拆除 `SerialQueue` 的 250 ms 串行节流，改为受限并发。理由：动机无记录、实测平台不限流、节流是网络耗时的 5 倍、tencent 并发完全不伸缩故保留串行毫无收益。
3. **不采纳**「惰性取源」（`change-log/0.43.2.md:85` 的待拍板项）作为本轮手段：按实测它只能省下节流那 40%，解决不了占一半的 tencent；且它会改变 `sourceFailed` 语义。该待拍板项按本次实测数据重新表述后再单独决策。

预期：420 首由约 7.0 分钟降至 1 分钟内。

### 决策 5：「取源失败」拆为三类原因，逐曲明细流上来

`platform_marked`（平台标记不可播）/ `no_match`（换源未命中）/ `no_url`（命中但直链为空）三类**补救手段完全不同**（分别对应换腿、修匹配、需登录态），合并为单一计数会让「接口腐烂」伪装成「用户没版权」——发现 2 中tencent 与 kuwo 两个故障长期不可见，正源于此。

同时修复 `onlineProgress.results` 恒为 `[]`（`importService.ts:262`）导致逐曲列表从不渲染的问题。显示位置为**导入弹窗**（`OnlinePlaylistLinkImport.vue`，ADR-0046 起由在线歌单页承载），不在在线歌单列表另设。

**5.1 归类优先级：`platform_marked` 是根因，优先于换源失败。**

实现初稿把 `platform_marked` 排在最后（理由是「它最浅，可能已被后续通道救过」）。实机验证**证伪**了这个排序：换源段对每个平台**无条件**记 `no_match`/`no_url`，而 `SOURCE_FAILOVER_ORDER` 恒非空 ⇒ `platform_marked` 永远被覆盖 ⇒ 恒为 0 的死计数。而它恰是本 ADR 新增 gdstudio 通道最该被看见的那一类。

改为 `platform_marked > no_match > no_url`。语义依据：平台把曲标成 VIP/付费 ⇒ **原平台只给试听片段是根因**，换源失败只是**后果**，不是另一类原因；补救手段也不同（要登录态 / 更多通道，而非修匹配）。

（该缺陷由实机验证阶段的穷举对拍发现：96 种 mock 组合下 `platform_marked` 出现 0 次。回归用例见 `runner.test.ts`的「platform_marked 是根因，优先于换源失败」。）

**5.2 逐曲 `results` 跨进程走增量切片。**

`OnlineTrackResult` 全文跨进程会在每曲一次的进度事件里带上 `lyricLrc` 正文（420 曲量级下每曲克隆一次整段歌词）。故进度事件只带**窄形状**（省 `lyricLrc` 与 `track.playable/album/...`），且 worker 侧维护上报游标、每次只发新增条目（发全量 = O(n²) 的结构化克隆开销）。

### 决策 6：Apple Music / Spotify 明确不做

gdstudio 不支持（400）、Apple 歌单免登录三条路均不通、Spotify 官方不提供音频。记入 ADR-0042 留白并附实测理由，避免将来重复调研。`itunes.apple.com/lookup`（免 token、单曲元数据齐全但不认歌单）作为将来可能的门留档。

### 决策 7：不移植 musicdl

其30 站链已被证伪为「同一问题的 30 种包装」，且许可侧 `README:85` 禁止打包分发（与本仓 Electron 打包形态冲突）、`README:86` 明文禁止规避访问控制。

若需借鉴外部换源经验，唯一许可干净的参考是 **`UnblockNeteaseMusic/server`（LGPL-3.0，7.8k star，2026-09-28 活跃，JavaScript）**—— 注意其取向是「解灰」而非「取完整无损音源」，目标不同。

## 验证方法学（结论可靠性的依据）

判定「完整曲 vs 试听片段」**必须四路交叉**，只看 HTTP 200 会误判（本次事故根因）：

1. 完整下载后落盘字节数（`statSync`，不信 `curl` 自报）；
2. `Content-Range` 的服务器侧 `total`（`-r 0-1`，不下文件）；
3. `ffprobe` 直接读**远程URL**（不用先下载）；
4. CDN 路径族（`jd-musicrep-ts` = 试听 / `jdymusic` = 完整，不依赖字节数）。

区分「限流」与「随机故障」：响应头有无 `Retry-After` / `X-RateLimit-*`；503 是否散落分布；提高请求密度后比率是否上升。

环境注意事项（供后续探针复用）：

- 沙箱内**禁止 Node `spawnSync`**（`EBUSY`，含 `ffprobe` 与 `cmd.exe`）⇒ 走 bash 侧调 ffprobe，或纯 Node 解析帧头。
- `curl` 访问 **Apple 系域名全部 segfault**，同一 URL 用 Node `fetch` 正常。
- `better-sqlite3` 选项是 `readonly`（`readOnly` 直接抛错）；`okashi.sqlite` 有活跃 `-wal`，只读打开可见最新数据。
- 临时探针一律放 `scripts/`，用完删除；`tests/` 只放环境无关的长期断言资产（ADR 见 `AGENTS.md` 文档维护节）。

## 被否决的备选

| 备选 | 否决理由 |
|---|---|
| 放开门禁让 `playable=0` 直试原平台 | 实测原平台对 VIP 曲只给 30 秒片段，会导致 40 首各播 30 秒即断 |
| 移植 musicdl 的 netease 部分当兜底 | 30 站链实测返回 45 秒片段；许可侧 README:85 禁止打包分发 |
| 移植 musicdl + 启动时逐站探活 | 探活解决「端点死了」，解决不了「端点返回片段」 |
| 全面移植 netease/kuwo/qq/kugou | kuwo 那120 行手写 DES 属白费（该端点实测不通） |
| gdstudio 只放播放期、导入期不解析 | 导入期不解析 ⇒ `sourceFailed` 统计失真，且播放期再解析白等 1.6 s |
| 用户自填各平台 token | 唯一需要它的 kugou/tencent 直链在匿名下无解，而 gdstudio 与 kuwo 新端点均免登录即可覆盖；token 会引入凭据存储与刷新维护。**⚠️ 本条理由已于 2026-10-08 被 ADR-0044 更正**：实测非网易云歌单（QQ 音乐 / 酷我）**匿名可读**，故理由应从「无解」改为「无需」——结论保留，推理链作废 |
| 用户登录 / Apple Music、Spotify 官方接口 | 见发现 7 |

## 遗留

- gdstudio 的 15% 503 重试次数上限与退避策略的具体取值，在实现时定并记录。
- 「惰性取源」待拍板项按本 ADR 决策 4.3 重新表述后单独决策。
- `change-log/0.41.0.md:72` 记的「landing 模式不写在线歌单记录」与 ADR-0042 决策 1 不一致，仍未兑现。

## 修订记录

### 2026-10-16：备选表「用户自填 token / 用户登录」的适用面澄清（ADR-0045）

本条备选的结论是「不做凭据」，其**适用面为外部平台取源**（kugou/tencent 直链、Apple/Spotify
官方接口）。ADR-0045（网易云账号连接）是**另一个场景**：用户自有网易云账号、只读、目标为
会员权益与个人数据——不改变本条的适用面，也不放松换源/假阳性防线。此外，登录态取源新增
为取源链**最前的第四段**（`'netease-session'`，排在原平台直试之前）：既有四段顺序、
`playable` 门禁、失败三分类（`platform_marked > no_match > no_url`）**全部不动**；
登录态段的「试听片段」结果会**补充** `platform_marked`（根因保留）。
