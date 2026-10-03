# 外部歌单导入：Meting 取源 + LRCLIB 兜底，落盘并入本地曲库（@okashi/music-import）

## Goal

用户提供网易云歌单链接/ID → Meting 取源（失败按 kuwo→tencent→kugou 自动换源）→ 平台歌词（tlyric 译文合并）/LRCLIB 兜底 → 下载音频 + 写 .lrc 落盘到曲库目录 → 现有扫描/索引/播放/词典链路原样复用。新增 `@okashi/music-import` 包 + main importService/HTTP 任务 + renderer「导入」视图。MVP：匿名、一次性快照、不写音频标签。见 ADR-0041。

本应用不是在线音乐播放器：外部平台只是**文件来源**，导入后的一切能力（注音/罗马音/分词/词典/词频/搜索/播放）都走既有链路，零 schema 改动。

## Requirements

- **R1 输入**：接受网易云歌单链接（`music.163.com/#/playlist?id=`、`/playlist?id=`、`/m/playlist/`、`y.music.163.com` 形态）或纯数字 ID；解析失败给出明确错误文案。
- **R2 预览**：拉取歌单名称/平台/曲目数与逐曲清单（含不可取源标记），只读确认；`start` 复用同一预览缓存，不重复请求。
- **R3 取源与换源**：主平台 Meting `site=netease`；单曲取不到可下载直链（VIP/版权/直链为空）→ 按 `kuwo → tencent → kugou` 依次以「标题+艺人」撞库（归一化匹配）取源；失败原因必须显式记录（ADR-0011：禁止吞错）。
- **R4 歌词**：原平台歌词（netease/tencent 的 `tlyric` 译文行**按同时间戳合并**写入同一 .lrc）→ 换源命中平台歌词 → LRCLIB（`track_name + artist` 精确匹配 + `syncedLyrics`，遵守 429/Retry-After）→ 全失败 = 该曲失败、**不落盘**（无 .lrc 的音频不会入库）。
- **R5 落盘**：音频写 `<首个音频根>/导入/<平台展示名> - <歌单名>/<歌手 - 标题>.<ext>`；歌词写歌词根同相对路径；Windows 非法字符清洗；先写 `.part` 再 rename；批内重名加序号。
- **R6 去重**：目标音频已存在 = 跳过（计入跳过数）；不做清单持久化（一次性快照）；不写音频标签。
- **R7 任务**：单飞（同时至多一个导入任务）、下载并发 2、可取消（停止调度新曲、中止在飞请求、清理 `.part`）；进度与逐曲失败清单可查询。
- **R8 接线**：HTTP 四端点 `preview / start / status / cancel`，handler 只做 transport；renderer 只经 `apiClient`；无新增 IPC；完成后显式触发一次增量索引（watcher 2s 防抖仍在）。
- **R9 UI**：新顶层视图「导入」（侧栏第 8 项）：链接输入 → 只读预览 → 开始 → 实时进度 → 结果报告（成功/跳过/失败清单）。全量导入，MVP 不支持勾选部分曲目。
- **R10 验证**：包内离线单测；两条新架构门禁（provider 单一实现 / renderer 不得直连外部平台域名）；`scripts/probe-import.mjs` 实网小样本冒烟（默认 dry-run）；CLI dry-run `import --plan <url>`。
- **R11 不变量**：不改 indexer / lyric-parser / jp-nlp / search / 索引库 schema / 媒体字节例外清单 / ADR-0038 四条边界；不引入无 ADR 依据的抽象（无 JobRegistry / EventBus / 通用分层）。

## 非目标（Out of Scope）

专辑/艺人/榜单/单曲导入；YouTube Music（需 Python sidecar）；Spotify / Apple Music（官方 API 无歌词文本、无可下载音频字节）；歌单同步/增量刷新；登录态与 VIP 获取；音频标签写入；导入清单持久化；代理配置。

## Acceptance Criteria（2026-10-03 自测通过；证据汇总见 `change-log/0.40.0.md` §3）

- [x] AC1 各形态链接与纯 ID 解析正确；非法输入 400 + 明确文案。（单测 golden 五形态 + bad_input；实机 preview 200）
- [x] AC2 preview 返回歌单名/曲目数/逐曲可取源标记；start 复用预览缓存。（实机 71 首；运行中 preview/start 均 409）
- [x] AC3 成功导入的曲目在「歌曲」「文件夹」视图中可见、可播放，歌词/注音/分词/词典可用（仅需增量索引，无需重建）。（实机 5 首可见；audio-file 200；song-lines 136 行；line-tokens 4 token）
- [x] AC4 直链不可得时换源生效（kuwo→tencent→kugou），记录 `resolvedFrom`；全失败进失败清单。（离线单测覆盖换源命中与全失败；真实歌单全部主平台可取源，未触发换源路径）
- [x] AC5 歌词链顺序正确；netease tlyric 合并后译文可在现有展示面显示；全失败曲目不落盘、无 `.part` 残留。（实机 65 组同时间戳译文；无歌词=失败不落盘由单测覆盖）
- [x] AC6 取消：不再调度新曲、中止在飞、清理 `.part`、状态 `cancelled`、已完成文件保留。（实机验证）
- [x] AC7 重复导入：目标文件已存在的曲目跳过；批内重名加序号，不覆盖。（实机重跑 3 首全跳过；序号为单测覆盖）
- [x] AC8 `pnpm typecheck`、`pnpm test`、`pnpm check:architecture`（含两条新门禁）全绿；renderer 零外部平台域名。（7 门禁 0 命中）
- [x] AC9 `pnpm probe:import` 在真实网络小样本可跑（默认 dry-run，不写真实曲库）。（实机 dry-run + `--out` 临时目录均通过）
- [x] AC10 CLI `import --plan <url>` 只打印解析/换源/歌词计划，零落盘、零副作用。（实机验证）

## 约束

- ADR-0038 四条边界 + ADR-0039 收口原样成立；新能力是**纯新增**，回滚=删包删接线删视图。
- `packages/*` 必须 Node 可独立导入与单测（硬约束）；渲染层与 main 其它模块不得直连外部平台。
- 校验类用例一律用临时夹具目录（不得拿真实曲库根当"应当失败"的输入）。
- 逆向接口腐烂视为常态：任何失败必须显式上报，不得静默降级为空结果。