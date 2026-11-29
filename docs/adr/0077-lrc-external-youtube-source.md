# ADR-0077: 外链音源曲目——本地 LRC 声明 YouTube 音源与 Electron 沙箱纯 JS 取流

- 状态：已接受并实施（2026-11-26，v0.83.0；**2026-11-29 由 ADR-0080 修订**：独立 `.lrc` `[yt:]` 解析退场，外链音源统一收口至 `.suta` 并扩展为网易云 + YouTube 双平台）
- 相关：ADR-0038（四条边界 / 索引族）· ADR-0042（在线歌单与播放缓存）· ADR-0050（不提供永久下载与播放缓存边界）· ADR-0051 / 0073（歌词语法 Sidecar）· ADR-0069（源文件时间轴编辑）· `CONTEXT.md` §扫描与索引

## 背景

SakuraUta 当前除本地曲库外，仅在线歌单接入了网易云音乐；其余海外/国内音乐平台逆向维护成本极高，且在线歌单曲目没有本地 `.lrc` 文件，无法直接使用源文件时间轴编辑（ADR-0069）与歌词语法 Sidecar（ADR-0051/0073）。与此同时，YouTube / YouTube Music 覆盖了绝大多数日音、ACG 与同人曲音源。

用户希望只需将带有 YouTube 地址声明的本地 `.lrc` 文件放入歌词扫描根，即可在无本地音频文件的情况下独立入库、进入搜索与完整学习闭环，点击播放时在线取流并复用可淘汰播放缓存。

## 决策

### 1. 领域身份：归入本地曲库（`song_state`），不并入 `remote_tracks`

无配对本地音频、但 `.lrc` 含有效 YouTube 音源声明的条目定义为**外链音源曲目（Linked-Source Track）**，归入 `song_state`（沿用基于歌词扫描根的 `songId`，不加 `remote:` 前缀）：

- 仅扫描配置的 `lyricsDirs`（未单设歌词文件夹时默认等同 `audioDirs`），维持「音频条目以歌词根为基准」的单一真相。
- **本地音频绝对优先**：同一 `baseKey` 同时存在本地音频文件与带音源声明的 `.lrc` 时，忽略外链声明、按普通本地歌曲入库。
- `song_state` 复用既有中性列：`media_kind = 'audio'`、`source_id = 'external:youtube'`、`media_path = 'youtube:<videoId>'`、`file_size_bytes = 0`。无需新建表或迁移旧列；`media_path` 随 Video ID 变化自动触发增量重索引。
- 因为是真实本地 `.lrc`，自动享有曲库目录树、源文件时间轴编辑（ADR-0069）与歌词语法 Sidecar（ADR-0051/0073）；`backfillDurations` 与驱动器不可用判定显式排除 `external:*` 媒体侧，扫描期保持纯本地零联网。

### 2. LRC 音源声明契约（中立且解耦）

- 键名大小写不敏感支持 `[yt:...]`（规范写法）与 `[youtube:...]`（兼容别名）。
- 值统一归一化为 11 位 YouTube Video ID，兼容 `youtube.com/watch?v=...`、`youtu.be/...`、`music.youtube.com/watch?v=...`、`youtube.com/shorts/...` 及裸 11 位 Video ID，自动剥离 `&list=` / `&t=` 等无关参数。
- 同一文件出现多条标签时取第一条合法值；仅含非法标签时按普通孤儿歌词跳过入库并记 warn 日志。
- LRC 内只保存中立的音源标识，不绑定具体取流引擎实现。

### 3. 取流引擎：MIT 纯 JS 三件套 + Electron 隐藏沙箱窗口（不引入 `yt-dlp`、不复制 AGPL 代码）

- 不复制 `folia-major`（AGPL-3.0）代码；采用 LuanRT 维护的三套 MIT 协议上游库：`youtubei.js`（InnerTube 请求）+ `bgutils-js`（BotGuard PO Token）+ `googlevideo`（SABR / 分段音频流）。
- 在 Electron 主进程维护一个**无 Node 集成、无外部网络访问（仅本地拦截脚本）、禁用后台节流**的隐藏沙箱窗口，运行 BotGuard 脚本生成 PO Token，并承接 `youtubei.js` 的 `Platform.shim.eval` 播放器挑战解密。
- **零外部二进制依赖**：用户无需安装 `yt-dlp` 或 `Deno`。
- **首期范围（MVP）**：仅纯音频流（自动挑选最高可用非会员原声轨，优先 Opus `itag 251`，兜底 AAC `itag 140` / 最高可用纯音频，不提供音质设置项与视频画面）；仅免登录访客 + 沙箱 PO Token（遭遇 `LOGIN_REQUIRED` / bot check 时显式报错，可选 YouTube 登录留作独立二期）。
- 网络请求自动继承操作系统系统代理（经 Electron `net.fetch` / session 系统代理，并兼容 `HTTPS_PROXY` / `HTTP_PROXY` 环境变量），不新增代理设置 UI。

### 4. 播放、缓存、封面、时长与 Anki 边界

- **统一播放入口**：Renderer 的 `getSongAudioUrl` 保持 `/api/audio-file?songId=...` 单点不变；主进程按 `resolveAudioSource` 区分本地磁盘音频与 YouTube 外链音频，全局播放、单句试听、队列、TTS 互斥与音量零分叉。
- **播放缓存（遵守 ADR-0050）**：复用 `remoteAudioCacheService` 的 `data/cache/remote-audio/`（2 GB LRU、80 MB 单文件上限、pin 保护、不可导出、不被扫描），缓存键绑定 `songId + videoId`；修改 `[yt:...]` 或删除 `.lrc` 后旧缓存自然失效并由启动清理回收。绝不提供永久下载到曲库目录的能力。
- **封面**：按「`.lrc` 同名本地单曲封面（`<曲名>.jpg/.png/.webp`）→ 按 `videoId` 拉取 YouTube 官方 600×600 方形专辑封面（回退 `maxresdefault`/`sddefault`/`hqdefault` 视频缩略图）并复用 `data/cache/covers/` 缓存 → 目录级 `cover.*`/`folder.*` 离线回退」解析，避免扁平多曲目目录下共享 `Folder.jpg` 遮蔽单曲封面。
- **时长**：扫描期不联网；播放加载后由 `<audio>` 报出时长经现有 `/api/song-duration` 自动回写 `song_state.duration_sec`。
- **Anki 切音**：命中播放缓存时直接复用缓存文件切音；未缓存时降级跳过原曲音频切片（保留词义/例句/TTS 正常制卡）并附非阻断提示，不在制卡时联网拉整首歌。
- **展示**：沿用现有本地文件名 / `songId` 标题口径（不联网覆写标题）；列表、搜索卡片与播放面展示低调的 `YT` 来源标识。

## 被否决的替代方案

| 备选 | 否决理由 |
| --- | --- |
| 外部调用 `yt-dlp` + Deno | 增加二进制分发/更新与用户配 Cookie 门槛，且代理 IP 下易触发 bot 拦截；违背「减少上手门槛」目标，也违背桌面端尽量不依赖外部子进程的原则 |
| 内嵌 YouTube IFrame 播放器 | 版权曲目频繁遭遇 Error 150/153 禁止外站嵌入与广告，且与现有 `<audio>` 全局播放/单句试听/队列/TTS 互斥管线割裂 |
| 复制 `folia-major` 的音源实现 | 其许可证为 AGPL-3.0，与仓库既有协议策略冲突（同 ADR-0050 否决 SPlayer-Next） |
| 把外链 `.lrc` 塞进 `remote_tracks` 表 | 会失去 `song_state` 的本地文件语义（曲库目录树、源文件时间轴编辑、语法 Sidecar 全部断链） |
| 首期一并做可选 YouTube 登录与全平台接入 | 登录态生命周期与反爬维护成本占整期一半以上；先验证免登录 + 沙箱 PO Token 闭环，再按实测决定是否需要二期登录 |

## 后果

**正面**：本地几 KB 的 `.lrc` 即可成为完整可检索、可学习、可调轴、可挂语法 Sidecar 的曲库条目；零外部二进制依赖；不触碰 ADR-0050 永久下载红线；复用既有播放与 LRU 缓存设施，不引入第二播放器。

**代价 / 风险**：YouTube 变更播放器挑战或 BotGuard 时需跟进升级 `youtubei.js` / `bgutils-js` / `googlevideo` 三个 npm 依赖；部分共享代理 / 机房 IP 在免登录模式下可能触发 `LOGIN_REQUIRED` 风控，需显式报错并在必要时由二期补齐可选登录兜底；隐藏沙箱窗口仅在 Electron 产品运行环境可用，浏览器联调模式（非产品目标）不支持沙箱取流。
