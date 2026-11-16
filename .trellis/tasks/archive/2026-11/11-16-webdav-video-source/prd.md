# WebDAV 视频源直连与索引支持

## Goal

为视频库增加第一阶段原生 WebDAV 媒体源：只读、视频优先，支持应用内目录浏览、远端扫描索引、字幕缓存和主进程 Range 代理播放，不依赖 RaiDrive 等本地挂载软件。

## Phase 1 Scope

- 只支持视频，不支持远程音频、歌词、封面和字幕库管理。
- 一个 WebDAV 连接下可以选择一个或多个视频根目录；本地视频目录继续保留。
- WebDAV 作为显式配置的来源，不根据 `Y:` 盘符、RaiDrive ProviderName 或 UNC 路径猜测。
- 远端媒体只读；不做上传、删除、移动、转码和 remux。
- 远程扫描先采用手动刷新和启动时增量，不做 `fs.watch`，也不默认轮询整个树。

## Requirements

### 来源与设置

- 设置页的“视频文件夹”增加“WebDAV”入口，并保留本地文件夹入口。
- 连接表单至少包含名称、URL、用户名、密码和“测试连接”。
- 提供应用内 WebDAV 目录浏览器：面包屑、目录列表、进入子目录、选择一个或多个视频根目录、返回和刷新。
- 已保存的来源显示连接状态、根目录和移除操作；本地/远端根目录可以并存，不引入第二套“当前活动源”状态。
- WebDAV 连接元数据写入设置；密码只能由 Main 使用 `safeStorage` 保存，不进入 renderer、DevTools、GET 响应、日志或 URL。
- URL 必须是 `http://` 或 `https://`，拒绝嵌入用户名/密码的 URL。

### 索引与搜索

- 扫描器支持 WebDAV 目录枚举、文件 stat 和远端字幕读取；只递归用户选择过的根目录，使用 `Depth: 1`。
- 远端条目具有稳定的来源身份。远端 `songId` 必须避免不同来源相同相对路径的静默碰撞；本地 `songId` 兼容行为保持不变。
- 远端扫描不能在 SQLite 写锁内进行：先完成扫描快照，再提交索引。
- 使用 ETag、Last-Modified 和 size 尽可能做增量判断；属性缺失时不得把“未知”当成“未变化”。
- 字幕读取必须经过本地缓存：缓存键包含 source id 和 ETag/Last-Modified，避免 `/api/line-tokens` 每次请求都访问 WebDAV。
- 远端不可达、认证失败或超时必须标记来源不可用，不得删除该来源的歌曲；只有显式移除来源才删除其数据。
- 第一阶段的视频索引继续遵守现有“需要可配对字幕”的产品边界；无字幕视频的完整目录能力不作为本期验收条件。

### 播放

- 保留 `/api/video-file` 端点；renderer 和 `useVideoPlayer` 不需要知道来源类型。
- Main 进程对 WebDAV 视频发起带 Basic Auth 的 Range GET，并保留 `206`、`Content-Range`、`Content-Length` 和 `Accept-Ranges`。
- 客户端断开时中止上游请求；不得退回完整文件下载。
- 远端服务器忽略 Range 或拒绝范围请求时，必须显式报错/降级，不能假装支持 seek。
- 302 重定向只允许在安全边界内跟随，不把 WebDAV Authorization 转发到不同 origin。
- 继续直放原始文件，不转码、不 remux，不新增视频字节缓存。

### 兼容与回退

- 本地视频目录、音频目录、歌词目录的行为不能回归。
- WebDAV 不可用时，本地来源仍应可用；页面不能因远端超时而无法启动。
- CLI 在存在 WebDAV 来源时必须显式失败或明确提示不支持，不能静默只扫本地目录。
- 第一阶段只承诺 OpenList/AList 兼容的 Basic Auth WebDAV；NTLM/Negotiate、SHA-256 Digest、Windows IIS 专有认证不作为验收条件。

## Acceptance Criteria

- [ ] 用户可添加 WebDAV 来源、测试连接、浏览远端目录并选择一个或多个视频根目录，重启后配置仍在。
- [ ] WebDAV 密码不出现在 `settings.json`、`/api/settings`、renderer 状态、日志或 URL 中。
- [ ] 远端扫描可以索引视频及配对字幕；搜索结果、字幕和播放链路能使用该视频。
- [ ] 视频播放由 Main 代理 WebDAV Range，返回 `206` 且支持 seek；不会因播放触发完整文件下载。
- [ ] 远端来源离线时索引保留且本地来源可正常使用；显式移除来源才删除对应数据。
- [ ] 本地视频/音频/歌词目录的现有测试与行为不回归。
- [ ] 远端扫描可取消/超时，扫描期间不持有跨网络的 SQLite 写锁。
- [ ] 新增测试覆盖 Unicode 路径、Basic Auth 失败、`207 Multi-Status`、302、Range/206 和忽略 Range 的服务器。
- [ ] `pnpm typecheck`、`pnpm test`、`pnpm check:architecture` 和桌面端构建通过。

## Notes

- 这是复杂任务，不能在 `task.py start` 前省略 `design.md` 与 `implement.md`。
- 第一阶段不追求“完整 WebDAV 文件管理器”，只做视频库需要的连接、目录选择和扫描。
- `Y:`/RaiDrive 仍可作为其他用户的可选使用方式，但不能成为本功能的依赖。
