# 在线音乐平台 Provider 集成（后端）

## Goal

参考 listen1 开源实现（listen1_chrome_extension 为本体，listen1_desktop 只是套 submodule 的 Electron 壳），新建 `packages/online-music` 包，把 netease / qq / kuwo / migu 四平台的开放接口能力（搜索、歌单广场、榜单、播放 URL、歌词）集成进 okashi 后端，补齐本地曲库缺曲的在线收听场景。

**本任务只交付后端**：包 + `/api/online/*` HTTP 路由族 + CLI `online` 子命令族 + 测试。前端 UI 面板另开任务。决策全量记录见 [ADR-0012](../../docs/adr/0012-online-music-providers.md)。

## Background / 探针结论

- listen1 全部 provider 是浏览器环境代码：全局 axios、DOMParser 爬 HTML、chrome.cookies / @electron/remote、window.forge 加密——迁 Node 必须 Promise 化 + 原生 fetch 重写。
- 能力差异：netease 最全（含 weapi/eapi 加密 + 翻译歌词）；qq 播放仅 128k、无登录接口；kuwo 依赖 token cookie + Secret 头（XOR 哈希）；migu 端点无签名最干净。xiami 已停服为纯空壳（直接丢弃）。
- 反爬现实：netease 搜索/歌词需伪造 Referer；qq `purl` 为空即 VIP；migu `copyright=0` 置灰；kuwo token 轮换需重试。
- okashi 后端是 `main-dev.ts` 拉起的 localhost:3001 Node HTTP 服务（handler 链），出站 HTTP 惯例是原生 fetch；packages 硬约束为 Node 独立运行 / 可 CLI / 可单测 / 不依赖 Electron。

## Requirements

### 功能范围（本期）

- **R1 四平台 provider**：netease、qq、kuwo、migu。每个 provider 实现统一 Promise 化契约：`search`（歌曲+歌单）、`showPlaylist`（广场）、`getPlaylistFilters`、`getPlaylist`（歌单/专辑/艺人/榜单）、`getTrackUrl`（播放地址）、`getLyric`（LRC 文本）。
- **R2 在线曲目临时播放**：不入 `okashi.sqlite`、不进 FTS/NLP 索引，仅存于播放会话状态（详见 design.md 的领域模型决策）。
- **R3 在线歌词实时富化**：在线歌词经 `@okashi/lyric-parser` 同步时间轴，逐行调 `@okashi/jp-nlp` 实时算注音/罗马音（不落库）。
- **R4 自动换源默认开启**：取地址失败时按 `autoChooseSources`（默认 `kuwo → qq → migu`）以"歌名+歌手"撞库重搜取 URL，需内置并发限流。
- **R5 码率策略**：最高优先 + 自动降档（netease 999k / migu SQ、ZQ / qq 服务端仅给 128k 即接受）。
- **R6 独立路由族**：桌面端后端新增 `/api/online/*`（search / playlists / playlist-detail / track-url / lyric），与本地 `/api/search` 完全隔离。
- **R7 CLI 子命令族**：`@okashi/cli` 增加 `online search` / `online url` / `online lyric` / `online playlist`，作无头冒烟与回归手段。
- **R8 Cookie 管理**：每平台内存 cookie jar，进程重启重种（kuwo 先访问首页取 token；netease 种 `_ntes_nuid` 系 + 播放带 `os=pc`；伪造 Referer/UA 在 fetch 层统一注入）。
- **R9 缓存**：内存 LRU（歌单详情/搜索结果，对标 listen1 100 条/1h）+ 播放 URL 按平台 TTL，全部不落盘。

### 明确不做（本期范围外）

- 登录 / 用户个人歌单（登录仅 netease 有真实接口，风控高）。
- 前端 UI 面板（另开任务）。
- kugou / taihe / bilibili / xiami 平台。
- Cookie 持久化、SQLite 持久缓存。
- 在线曲目入本地索引 / 混合曲库。

### 硬约束（来自 AGENTS / Trellis spec）

- `packages/*` 必须 Node 独立运行、可 CLI、可单测，不依赖 Electron/UI；SQLite 统一 better-sqlite3（本包不落库，无 SQLite 依赖）。
- 出站 HTTP 一律原生 fetch（仓库无 axios）。
- 改 API/数据结构必须同步更新调用方与类型声明；新接口同步 `main-dev.ts` / `env.d.ts`。
- **不做静默降级**：上游失败必须显式上报（ADR-0011 教训），置灰曲目显式标记。
- 法务立场：仅限个人学习研究，不分发不商用（ADR-0012 已书面记录）。

## Acceptance Criteria

- [x] `packages/online-music` 新建，`pnpm typecheck`、`pnpm test` 通过，导出符合仓库 ESM-only 惯例。
- [x] 四平台 provider 均实现统一契约；真实网络下每个平台至少冒烟通过 `search` + `getTrackUrl` + `getLyric`。
- [x] `/api/online/*` 路由族接入 main-dev.ts，handler 注入式签名与现有 handler 一致，`env.d.ts` 类型同步。
- [x] 自动换源：主平台取 URL 失败时能撞库取到备用 URL（有回归用例）。
- [x] 在线歌词返回带注音/罗马音的结构（jp-nlp 实时富化），罗马音按空格分段。
- [x] CLI `online search/url/lyric/playlist` 四子命令可用，输出可读。
- [x] 上游失败显式报错（非静默空数组）；VIP/版权置灰曲目有明确标记字段。
- [x] 不污染本地搜索：本地 `/api/search` 行为零变化（回归 `可愛い/かわいい`、`痛い`、`金輪際` 等既有词表）。
- [x] 单元/集成测试覆盖：契约形状、换源编排、cookie jar、LRU/TTL、置灰判定（网络相关用可注入 mock，不依赖真实外网）。

## Notes

- 复杂任务：`design.md`（技术设计）与 `implement.md`（执行计划）随本 PRD 一并提供，`task.py start` 前置。
- listen1 源码探针已下载至工作区 `listen1_providers/`，实现时逐文件对照移植。
