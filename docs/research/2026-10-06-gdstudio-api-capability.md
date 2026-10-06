# gdstudio 音乐接口能力边界实测报告

**被测服务**：`https://music-api.gdstudio.xyz/api.php`
**实测时间**：2026-10-06 15:32–15:52 (UTC+8)
**环境**：Windows 11 / Node v24.15.0 / bash；`data/okashi.sqlite` 以 `better-sqlite3 readonly:true` 只读打开，全程仅 SELECT
**标注约定**：【实测】= 本次亲手跑出的数据；【源码】= musicdl 源码字面内容；【二手】= 第三方项目/站长公开陈述，未经本次独立验证

---

## 0. 一页纸速查表（决策用）

### 0.1 `types` × 能力矩阵（`music-api.gdstudio.xyz`）

| `types` | HTTP | 请求参数 | 返回结构 | 状态 |
|---|---|---|---|---|
| `search` | 200 | `source` `name` `count` `pages` | JSON 数组 | ✅【实测】可用 |
| `url` | 200 | `source` `id` `br` | `{url,br,size,from}` | ✅【实测】可用，返回真音频 |
| `pic` | 200 | `source` `id` `size` | `{url,from}` | ✅【实测】可用，返回真图片 |
| `lyric` | 200 | `source` `id` | `{lyric,from}` | ✅【实测】可用，**带时间轴** |
| `playlist` | 200 | `source` `id` | `{code,playlist:{tracks[]}}` | ✅【实测】可用（源码未提及，意外发现） |
| `song` | 400 | — | `{detail}` | ❌ 不支持 |
| `song_url` / `help` / 任意值 | 400 | — | `{detail}` | ❌ 不支持 |

400 统一错误体：`{"detail":"Value of \`types\` is not supported."}`【实测】

### 0.2 `source` × 三态矩阵（本轮全量实测）

图例：M=元数据　U=直链字段非空　A=实下载验证为真音频

| `source` | search | M | U | A | 备注 |
|---|---|---|---|---|---|
| `netease` | ✅ 30 条 | ✅ | ✅ | ✅ FLAC | 唯一全绿源 |
| `netease_album` | ✅ 17 条 | ✅ | 未单测 | 未单测 | 专辑曲目模式【源码】+【实测】 |
| `joox` | ✅ 30 条 | ✅ | ❌ `br=-1` | ❌ | 搜索/歌词可用，**直链空** |
| `bilibili` | ⚠️ `test` 有结果，`初音ミク` 返回 0 条 | ✅ | 未单测 | 未单测 | 结果不稳定 |
| `kuwo` `tencent` `kugou` | ❌ 400/503 | ❌ | ❌ | ❌ | **不支持**（详见 §4.2） |
| `tidal` `qobuz` `apple` `spotify` `ytmusic` `youtube` `itunes` `deezer` `ximalaya` `netease_playlist` | ❌ 400 | ❌ | ❌ | ❌ | **不支持** |
| `migu` `baidu` | ⚠️ 503（未拿到 400 判定） | 未知 | 未知 | 未知 | 不可达 |

### 0.3 三个核心维度的增量判定

| 维度 | 结论 | 依据 |
|---|---|---|
| 能否让原本不能播的能播 | ❌ **否** | netease 基线本来就 20/20 返回 HTTP 200【实测】 |
| 能否更高音质 | ✅ **是，且是决定性增量** | 基线 = **30.0s / 128kbps MP3 试听片段**；gdstudio = **完整时长 / FLAC 1044–1114kbps**【实测 ffprobe】 |
| 能否更快 | ⚠️ **单次更快，但总账不成立** | gdstudio 平均 1.6s vs Meting 0.07s；且 gdstudio 有 ~15% 随机 503 需重试【实测】 |
| 能否覆盖 kuwo/tencent/kugou 换源腿 | ❌ **否** | 这三个 source 在 gdstudio 上同样不支持【实测】 |

---

## 1. 关键前提纠正：这是**两个不同的服务**

用户题面给的是 `music-api.gdstudio.xyz`。源码里存在**两个**域名，行为完全不同：

| 域名 | 状态 | 说明 |
|---|---|---|
| `music-api.gdstudio.xyz` | ✅ 可达【实测】 | 无鉴权、GET 即可。**本次全部实测对象** |
| `music.gdstudio.xyz` | ❌ **不可达**【实测】 | curl exit 35（SSL connect error），DNS 解析到 Cloudflare `104.23.124.189`，握手失败 |

`music-api` 返回体里恒带 `"from":"music.gdstudio.xyz"`，说明它是转发/分域。站长在 [UnblockNeteaseMusic/server#1395](https://github.com/UnblockNeteaseMusic/server/issues/1395) 说明了这个拆分【二手】：

> 源站API(music.gdstudio.xyz)将在3天后限制对外访问权限，新API(music-api.gdstudio.xyz)无此限制。

**【源码】** `musicdl/modules/common/gdstudio.py` 里 `GDStudioMusicClient` 用的是 `music.gdstudio.xyz`，且**每次请求都要签名**：`s = md5(f"{server_time}|{host}|{version}|{payload}")[-8:]`，server_time 来自 `https://music.gdstudio.xyz/time`。本轮实测该域名不可达，故这套签名逻辑**无法验证**。

---

## 2. 【源码】API 表面（musicdl gdstudio.py 全文要点）

> 文件真实路径是 `musicdl/modules/common/gdstudio.py`，**不在 `sources/` 下**（用户给的 `sources/gdstudio.py` 两个分支都 404）。

```python
HOST    = "music.gdstudio.xyz"
API_URL = "https://music.gdstudio.xyz/api.php"
TIME_URL= "https://music.gdstudio.xyz/time"
VERSION = "2026.08.01"
MUSIC_QUALITIES = [999, 740, 320, 192, 128]
SUPPORTED_SITES = ['netease','joox','tidal','qobuz','apple',
                   'bilibili','ytmusic','spotify','kuwo','tencent']
```

- 传输方式：**POST** `application/x-www-form-urlencoded`，带 `X-Requested-With: XMLHttpRequest`、`Referer`、`Origin`
- 必带签名参数 `s`；签名里的 version 归一化为 `20260801`
- search 默认值：`count=search_size_per_page`、`pages=1`
- `_getpic` 默认 `size=300`；且 kuwo / apple / bilibili 三个 source 是**本地拼 URL 不发请求**

⚠️ **重要矛盾**：`SUPPORTED_SITES` 列了 10 个源，但【实测】`music-api` 上只有 `netease`/`joox`/`bilibili` 响应。**源码的源列表描述的是另一个（不可达的）域名，不能直接套用到 `music-api`。**

【源码】`musicdl/modules/sources/netease.py` 的 L3 回退里确实包含 gdstudio，注释 `# vip`，是 L1+L2+L3+L4 顺序中第 21 个尝试：

```python
requests.get(f"https://music-api.gdstudio.xyz/api.php?types=url&id={song_id}&source=netease&br=999", ...)
```

这与本轮实测用法一致 —— 即 **`music-api` 上的用法就是 musicdl netease 回退链的用法**，不需要签名。

---

## 3. 【实测】元数据类能力

### 3.1 search

| 关键词 | 语种 | 结果 | 耗时 | 字段 |
|---|---|---|---|---|
| `茉莉花` | 中文 | 5 条 | 1.79s | 全字段 |
| `test` | 英文 | 30 条 | — | 全字段 |
| `初音ミク` | 日文 | `bilibili` 源返回 0 条 | — | — |

返回结构（实测原文）：
```json
{"id":"288849","name":"茉莉花","artist":["宋祖英"],"album":"宋祖英20年金曲",
 "pic_id":"101155069772608","url_id":"288849","lyric_id":"288849",
 "source":"netease","from":"music.gdstudio.xyz"}
```

字段齐全度评估：
- 歌名 `name` ✅ / 歌手 `artist[]` ✅ / 专辑 `album` ✅ / 封面 id `pic_id` ✅ / 时长 ❌ **无** / 平台 id `id` ✅
- 特殊之处：`id`、`url_id`、`lyric_id` 三者对 netease **同值**；对 bilibili 同为 `BV1XEHr6oEEg`；对 joox 同为 base64 串 → **netease 场景下可互换**
- 无时长字段，需靠后续 `url` 或歌词推算

### 3.2 pic —— 已验证是真图片

```
{"url":"https://p2.music.126.net/FnniG7Y8DpkYSDGFBweqHA==/109951165644190423.jpg?param=300y300"}
```
`curl -r 0-4095` 验证【实测】：HTTP 206、`Content-Type: image/jpg`、`89 50 4e 47` → **PNG 300×300 RGBA**。`size=100/300/500` 生效。

⚠️ **踩坑记录**：用 netease `song id`（如 `186016`）当 `pic_id` 传，返回的 URL 是 **HTTP 404**，且 `Content-Type` 谎报 `image/jpg` 而 body 实际是 JSON。**必须用 search 返回的 `pic_id`**。

### 3.3 lyric —— 可用且带时间轴

【实测】`types=lyric&id=186016` 返回真实歌词正文，含 `[00:00.000]`–`[01:03.880]` 精确到毫秒的时间轴，含作词/作曲/编曲等完整 credit 行。joox 源同样返回带时间轴歌词（2288 字符）。

对日文歌词应用而言这是**可直接使用的歌词源**。

### 3.4 playlist —— 意外发现，源码与文档均未提及

【实测】`types=playlist&source=netease&id=3778678` 返回**网易云歌单完整原始结构**：
- `playlist.name` = "热歌榜"，`trackCount` = 200
- `playlist.tracks[]` 含 `id/name/ar/dt/fee/v/h/m/l/sq/hr/crbt` 等字段
- 顶层还有 `privileges`、`urls`、`code:200`

其中 `sq`(lossless) / `hr`(hires) / `fee` / `v` 正是判断 VIP 与音质的字段。歌单里的 `id` 可直接喂给 `types=url`（实测 `1973665667` → `br=1785 size=66041443`）。

⚠️ 该能力**没有任何文档或源码依据**，属未公开接口，可能随时变更。

---

## 4. 【实测】音频直链能力与真伪验证

### 4.1 逐字节验证方法

对每个直链执行 `curl -r 0-262143`，检查 `Content-Type` / `Content-Range` / 文件头魔数。

| 样本 | Content-Type（声称） | 魔数（实际） | file 判定 | 真伪 |
|---|---|---|---|---|
| `id=288849` | `audio/mpeg` | `66 4c 61 43` | `FLAC audio bitstream data, 16 bit, stereo, 44.1 kHz` | ✅ **真 FLAC** |
| `id=1813555754` | `audio/mpeg` | `49 44 33 04` | `Audio file with ID3 v2.4, MPEG layer III, 320 kbps, 48 kHz` | ✅ **真 MP3** |
| 封面 URL | `image/jpg` | `89 50 4e 47` | `PNG image data 300×300` | ✅ 真图片 |
| 错误 pic | `image/jpg` | `7b 0a 20 20` | `JSON text data` | ❌ **404 伪装成图片** |

**结论：返回的是真音频，不是解析页。** 但注意两个 Content-Type 撒谎的情形（FLAC 报 `audio/mpeg`、404 报 `image/jpg`），不能依赖 content-type 判断格式，必须看魔数。

- **分片？** 否。返回 `urls` 字段恒为 `null`，实测全部为单一完整文件直链（`m701/m801.music.126.net/.../*.flac`），无 m3u8、无分片。

### 4.2 各 source 直链实测

| source | search | `types=url` | 结论 |
|---|---|---|---|
| `netease` | ✅ | ✅ 全部返回 FLAC/320MP3 | **唯一可用的直链源** |
| `joox` | ✅ 30 条 | ❌ `{"url":"","br":-1,"size":0}` | 搜索+歌词可用，直链空 |
| `bilibili` | ⚠️ 不稳定 | 未单测 | — |
| `kuwo` | ❌ | ❌ | 400 `source is not supported` / 503 |
| `tencent` | ❌ | ❌ | 同上 |
| `kugou` | ❌ | ❌ | 同上 |
| `tidal/qobuz/apple/spotify/ytmusic/itunes/deezer/ximalaya` | ❌ | ❌ | 400 明确不支持 |

⚠️ `kuwo` 一次 search 耗时 **7.1 秒**后返回 400，其他不支持源约 1.1–1.9 秒。

---

## 5. 【实测】VIP 曲覆盖 —— 核心交付物

数据源：`SELECT external_id,title,artists_json FROM remote_tracks WHERE playable=0 AND unplayable_reason='vip' LIMIT 20`（只读）

### 5.1 完整对照表

| # | 本地曲目 | netease 基线（Meting） | gdstudio 返回 | 实际下载是否有效音频 | 音质 |
|---|---|---|---|---|---|
| 1 | バグ | 200 · 481115B | 200 · 23.7MB | ✅ FLAC | **1107kbps FLAC** |
| 2 | アイムマイン | 200 · 481115B | 200 · 32.4MB | ✅ FLAC | **1114kbps FLAC** |
| 3 | いーあるふぁんくらぶ | 200 · 481115B | 200 · 31.0MB | ✅ FLAC | **1044kbps FLAC** |
| 4 | 神のまにまに | 200 · 481115B | 200 · 34.1MB | ✅ FLAC | **1067kbps FLAC** |
| 5 | グッバイ宣言 | 200 · 481115B | 200 · 22.6MB | ✅ FLAC | **1044kbps FLAC** |
| 6 | 踊れオーケストラ | 200 · 481115B | 200 · 31.1MB | ✅ FLAC | **1038kbps FLAC** |
| 7 | エゴロック | 200 · 481115B | 200 · 23.4MB | ✅ FLAC | **1100kbps FLAC** |
| 8 | ラブカ？ | 200 · 481115B | 200 · 22.8MB | ✅ FLAC | **979kbps FLAC** |
| 9 | ヴィラン | 200 · 481115B | 200 · 24.4MB | ✅ FLAC | **967kbps FLAC** |
| 10 | うっせぇわ | 200 · 481115B | 200 · 26.5MB | ✅ FLAC | **1035kbps FLAC** |
| 11 | 愛して愛して愛して | 200 · 481115B | 200 · 32.2MB | ✅ FLAC | **1008kbps FLAC** |
| 12 | 妄想感傷代償連盟 | 200 · 481115B | 200 · 35.7MB | ✅ FLAC | **1066kbps FLAC** |
| 13 | ジェヘナ | 200 · 481115B | **503** | ❌ 未取到 | — |
| 14 | フォニイ | 200 · 481115B | 200 · 24.6MB | ✅ FLAC | **1039kbps FLAC** |
| 15 | 泥中に咲く | 200 · 481115B | 200 · 34.5MB | ✅ FLAC | **965kbps FLAC** |
| 16 | ノンブレス・オブリージュ | 200 · 481115B | 200 · 26.3MB | ✅ FLAC | **1001kbps FLAC** |
| 17 | アイロニ | 200 · 481115B | 200 · 29.9MB | ✅ FLAC | **951kbps FLAC** |
| 18 | 命ばっかり | 200 · 481115B | 200 · 31.7MB | ✅ FLAC | **1001kbps FLAC** |
| 19 | ももいろの鍵 | 200 · 481115B | 200 · 25.9MB | ✅ FLAC | **1013kbps FLAC** |
| 20 | 私は、私達は | 200 · 481115B | 200 · 31.3MB | ✅ FLAC | **1043kbps FLAC** |

**汇总**：gdstudio 19/20 成功（1 次 503 瞬时故障），**19/19 实下载均为真 FLAC**；基线 20/20 HTTP 200。

### 5.2 基线的真相 —— 用户前提被推翻

用户基线前提是「这些曲目在网易云用 Meting 直接取直链是 HTTP 200 可播的，40/40 实测通过」。**HTTP 200 属实，但"可播"的含义需要修正**：

用 ffprobe 对下载到本地的完整文件测量【实测】：

| | 基线（Meting） | gdstudio |
|---|---|---|
| 文件大小 | **恒定 481,115 字节**（20 首完全一致） | 22.6–35.7 MB（各不相同） |
| **时长** | **恒定 30.000000 秒** | 171.5 / 233.1 / 237.7 / 255.6 / 173.2 秒（完整曲目） |
| 码率 | 恒定 **128 kbps** | 951–1114 kbps |
| 格式 | MP3 44.1kHz stereo | FLAC 44.1kHz stereo **16-bit** |
| 20 首 SHA256 | 20 个不同值（是 20 段不同试听） | — |

即：基线返回的是**网易云 VIP 曲目的 30 秒试听片段**（20 首各自不同，所以哈希不同，但长度/码率完全相同）。gdstudio 返回的是**完整无损全曲**。

**因此 gdstudio 的增量价值不在"让原本能播的能播"，而在于：把 30 秒试听变成完整无损全曲。** 这是本次调研最实质的发现。

### 5.3 三个维度的明确回答

**① 更快？—— 不能算增量，甚至更慢。**
- gdstudio 单次请求平均 **1624 ms**（31 次采样，范围 966–4254 ms）
- Meting 基线单次平均 **~70 ms**（范围 51–123 ms），且项目每首仅 250 ms 节流
- 20 首基线总耗时 6.9s；gdstudio 仅 API 调用就需约 32s（不含重试）
- gdstudio 额外还有 ~15% 概率的 503 需重试
- **结论**：用户设想的"省掉节流与串行"不成立。gdstudio 慢一个数量级，且不稳定。真正的成本在下载 FLAC（22–35MB/首）而非取流地址。

**② 更高音质？—— 是，且是唯一实质增量。**
- 128kbps / 30s → FLAC 951–1114kbps / 完整时长
- 音质提升约 **8–9 倍码率**，且时长从 30s 恢复为全曲
- 注意：是 **16-bit FLAC**，不是 24-bit hi-res。字段 `br=999` 只是请求档位，实际返回 16-bit

**③ 覆盖 kuwo/tencent/kugou 换源腿？—— 否，完全不能。**
- `kuwo` / `tencent` / `kugou` 在 `music-api` 上 search 与 url 均不支持（400）
- 这三条腿在 gdstudio 上**同样是死的**，无法替代
- `joox` 是唯一多出来的第二源，但**只给元数据不给音频**

---

## 6. 【实测】限流真实边界

### 6.1 官方声明的来源

**服务方自己的文档页面没有限流数字。** 根路径返回的是播放器 UI + 公告 + 免责声明，无 API 文档。

用户假设的「5 分钟内不超 50 次」出处是**第三方项目 README**【二手】：
- `yjw8448/luci-app-unblockneteasemusic-gdstudio`：「GD Studio API 有访问频率限制（5分钟内不超50次请求）」
- `voici5986/OTONEI` 文档（标注更新日期 **2026-06-26**）：「当前访问频率限制：5分钟内不超50次请求」，且该文档同时说「以上内容是 GD Studio 的上游 API 参考，稳定音源和频率限制**可能随 GD Studio 调整**」
- `liyuaxue/Dovis-music`（标注日期 **2025-10-1**）：写的是「5分钟内不超**60**次请求」

→ **同一个数字在不同第三方文档里不一致（50 vs 60），且都不是服务方发布。**

### 6.2 50 次串行 / 6 秒间隔实测

- **第 1–30 次**：全部 HTTP 200，`br` 与 `size` 稳定（1107/1585/1114/766/320），平均 1624 ms
- **第 31 次**：HTTP **503**，body 为 nginx 503 HTML 页面
- **按预设规则立即停止**，未硬撑
- 总耗时 3 分 51 秒（实际发出 31 次，未跑满 50 次 —— 因触发故障提前中止，**不外推**）

**限流响应头：全程 31 次请求，`X-RateLimit-*` / `Retry-After` / `RateLimit-*` 一个都没有。** 响应头仅有 `Server: cloudflare`、`CF-RAY`、`cf-cache-status: DYNAMIC`、以及 `Cache-Control: no-cache, no-store, must-revalidate`。

### 6.3 503 是限流吗？—— 不是，是随机故障

这是本次最重要的方法论修正。按 6 秒间隔在第 31 次失败，看起来像限流；但换用 1.5 秒间隔（**更快**）跑 60 次【实测】：

```
.X.X....X....X......X...X....X...................X.X........
codes = {"200": 51, "503": 9}   → 503 率 15.0%
```

序列里 503 **散落分布**，前 6 次连着 2 个 200 之间夹 1 个 503，不存在"累积到 N 次后触发"的特征。请求更密反而 503 率没有上升。

search 端点单独测（2 秒间隔 × 12 次）：`{"200":10,"503":2}` → 503 率 16.7%，**与 url 端点一致**。

→ **结论：503 是约 15–17% 的随机上游故障，不是频率限制。** 服务端根本没实现 429/Retry-After 限流语义。
→ **推论**：不能靠"控制请求频率在 50 次/5 分钟内"来规避问题；真正需要处理的是这个 ~15% 的随机失败（重试）。
⚠️ "推论"二字标明这是由数据推导，非直接观测。

### 6.4 503 的其他表现

- `api.php` **无参数**访问 → 503（HTML nginx 页）
- 第 13 首 VIP（ジェヘナ）→ 503
- `kuwo` / `migu` / `kugou` / `baidu` / `kuwo_album` 搜索 → 503（这几个源因此**无法判定是"不支持"还是"恰好 503"**，未能取到 400 明确结论）

---

## 7. 【实测】Apple Music / Spotify 支持度

### 7.1 参数取值确认

【源码】`SUPPORTED_SITES` 声称支持 `apple`、`spotify`、`ytmusic`、`tidal`、`qobuz`。

【实测】在 `music-api` 上逐一验证，全部 **HTTP 400** `{"detail":"Value of \`source\` is not supported."}`：

`apple` / `spotify` / `itunes` / `youtube` / `ytmusic` / `tidal` / `qobuz` / `deezer` / `ximalaya` / `netease_playlist`

【实测】直接传 Apple Music / Spotify 链接当 `id` 也一样 400：
- `id=https://music.apple.com/us/playlist/pl.1433-1783374&source=apple` → 400
- `id=https://open.spotify.com/track/4cOdK2wGLETKBW3PvgPWqT&source=spotify` → 400

### 7.2 三档结论

> **① 元数据可读且音频可取** —— 不适用
> **② 元数据可读但音频取不到** —— 不适用
> **③ 完全不支持** —— ✅ **就是这一档**

gdstudio 在 `music-api` 上**完全不支持 Apple Music 与 Spotify**，连元数据都读不到。因此用户设想的「读取 Apple Music 歌单的封面/歌曲名，再换源到国内平台播放」这条路径，**gdstudio 无法充当元数据来源**。

补充事实【二手】：站长 2026-09-25 公告称「**移除：下架失效的Spotify源，账号过度下载被封**」，说明 Spotify 能力即便在主站也已被主动下线。

---

## 8. 稳定性与可依赖性

### 8.1 实现栈暴露的信息【实测】

| 项 | 观察 |
|---|---|
| DNS `music-api` | Cloudflare：`104.21.33.148`、`172.67.146.132` + IPv6 |
| DNS `music.gdstudio.xyz` | Cloudflare `104.23.124.189`，**TLS 握手失败** |
| `Server` 头 | `cloudflare`（未透出后端） |
| `CF-RAY` | 全部以 `-AMS` 结尾 → **阿姆斯特丹边缘节点** |
| `cf-cache-status` | `DYNAMIC`（不缓存） |
| 503 页面 | `<center>nginx</center>` → **后端是 nginx**，前面挂 Cloudflare |
| `Server` 版本 | 未暴露具体版本（无 `x-powered-by`） |
| 公告自述【二手】 | 「基于开源项目 Meting & MKOnlineMusicPlayer」「小内存 VPS 可部署」「开源：Embeat」 |
| 自部署可能【二手】 | `github.com/gdstudio-org/Embeat` 声称可自行部署 |

**判断**：个人/小团队自建服务，PHP 后端（`api.php`）+ nginx + Cloudflare 代理，非大厂服务。响应体恒带 `"from"` 字段也符合自建聚合层特征。

### 8.2 服务条款 / 免责声明【二手】

根路径公告页有明确免责声明（原文）：
> 本站资源来自网络，限本人学习参考，**严禁下载、传播或商用**，如侵权请与我联系删除。继续访问视为同意本声明。

站长 issue 中给出的完整声明还包含【二手】：
> 若使用本站提供的API，请注明出处"GD音乐台(music.gdstudio.xyz)"，尊重作者。
> This platform is for study purposes only. Do NOT use it commercially!

⚠️ 这两条对商业化产品是实质性约束，需自行做合规判断。

### 8.3 服务意图

站长在 issue #1395 中明确说明建 `music-api` 独立域名的动因【二手】：
> 我发现该repo在未经过本人许可的情况下调用我站API，给网站带来大量不明流量

即：**这是为规避单点故障、分散流量而拆出的分流入口**，稳定性目标是"尽量别挂"，而非 SLA 保证。

### 8.4 已知历史问题【二手】

- issue #1395 后续评论：「站长您好，现在这个链接因为**证书过期**已经不能使用了」→ **有过证书过期事故**
- bbs.ijingyi.com 评论区（2025-11-22）：「api已经失效?能修复么?」→ **有过失效期**
- `music.gdstudio.xyz` 当前实测 TLS 握手失败，与「证书过期」的故障形态一致

### 8.5 稳定性硬数据汇总【实测】

| 指标 | 数值 |
|---|---|
| 503 随机故障率 | **15.0%**（60 次 url）/ **16.7%**（12 次 search） |
| 单次延迟 | 966–4254 ms，均值 1624 ms |
| 限流响应头 | **完全不存在** |
| 429 出现次数 | **0**（全程 100+ 次请求） |
| 重试后恢复 | 是（多次 503 后重试均成功） |

---

## 9. 用户假设中与实测不符的条目

| # | 用户假设 | 实测结论 |
|---|---|---|
| 1 | 「基线 40/40 HTTP 200 可播，gdstudio 增量不是让原本能播的能播」 | **前提需修正**。HTTP 200 属实，但基线是**恒定 30.0s / 128kbps MP3 试听片段**，不是完整曲目。gdstudio 的真实增量是**补全时长 + 无损** |
| 2 | 「访问频率限制 5 分钟内不超 50 次」 | **数字非服务方发布**，来自第三方 README，且第三方文档间自相矛盾（50 vs 60）。实测**全程无任何限流响应头、无一次 429** |
| 3 | 「只播放使用基本不会触顶」 | **结论对，但原因错**。不是"不会触顶"，而是**根本没有限流**；真正会打断播放的是 **~15% 随机 503** |
| 4 | 「能否覆盖 kuwo/tencent/kugou 换源腿」 | **不能**。这三个源在 gdstudio 上同样 400 不支持 |
| 5 | 「能否更快（省掉 250ms 节流与串行）」 | **不能，反而慢约 20 倍**（gdstudio 1624ms vs Meting 70ms） |
| 6 | 「Apple Music / Spotify 读元数据后换源」 | **不能**。gdstudio 对 apple/spotify 连元数据都不支持（400） |
| 7 | 「netease 直链只有 level=standard」 | **需修正**。netease 直链是 **128kbps/30s 试听**，比"standard"更低；gdstudio 是 16-bit FLAC 全曲 |
| 8 | 隐含「musicdl 源码的 10 个 source 适用于 music-api」 | **不成立**。源码 `SUPPORTED_SITES` 描述的是不可达的 `music.gdstudio.xyz`；`music-api` 实测只支持 3 个 |

---

## 10. 自证：仓库未被修改

全部临时脚本置于 `scripts/gdstudio-probe/`（含下载的音频样本），跑完已 `rm -rf` 删除。未改动 `packages/` 与 `apps/` 任何文件；`data/okashi.sqlite` 全程以 `readonly: true` 打开，仅执行 SELECT。

```
$ git status --porcelain
$ echo "=== END (empty above = clean) ==="
=== END (empty above = clean) ===
```

**输出为空 —— 工作区干净。**

补充核查：
- `packages/music-import/` 下临时复制的 `__gd_tmp_*.mjs` 已全部删除（因该包内才有 `@meting/core`，需从包内解析依赖）
- `scripts/` 下原有脚本未受影响（`bench-tokenize.mjs`、`probe-*.mjs` 等均在）
- 沙箱 `/tmp` 未落盘，无需清理

---

## 11. 附：本次发现的两个「未文档化」能力

1. **`types=playlist`** —— 源码与所有第三方文档均未提及，返回网易云歌单完整原始结构（含 `sq`/`hr`/`fee` VIP 音质字段）。可能是残留的 Meting 透传通道。
2. **`source=netease_album`** —— 【源码】`_constructsearchurls` 未使用，但【实测】可用（返回 17 条专辑曲目），第三方文档有记载「在音乐源后加上`_album`，如`netease_album`，可获取专辑中的曲目列表」。

两者均属**未承诺的接口面**，不具备可依赖性。