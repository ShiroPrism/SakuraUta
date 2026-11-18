# ADR-0062: 原生 WebDAV 视频来源

- **状态**：accepted（2026-11-16；WebDAV 连接 / 扫描根拆分与身份命名由 ADR-0067 修订，媒体边界不变）
- **相关**：ADR-0027（视频库与字幕）、ADR-0028（不转码直放）、ADR-0030（索引 schema 命名）、
  ADR-0038（架构收敛）、ADR-0042（远程曲目边界）、ADR-0047（产品与技术命名）

## 背景

视频库此前只接受本地绝对路径。用户需要把 WebDAV 上的视频直接作为视频来源使用，
但不应依赖 RaiDrive 等系统挂载软件，也不能把 WebDAV URL 当作“伪本地路径”塞进
`videoDirs`。

WebDAV 还必须参与目录浏览、远端扫描、字幕读取、索引身份和 Range 播放；只给播放器
增加一个 URL 输入框会绕开现有“视频 + 可配对字幕”的索引边界。

## 决策

1. **只读视频来源**
   - 第一阶段只接视频（`.mkv` / `.mp4`）与同目录树字幕（`.ass` / `.srt`）。
   - 不做远端音频 / 歌词 / 封面、上传、删除、移动、轮询整树、转码或 remux。
   - 一个连接可选多个根目录；本地 `videoDirs` 与远端 roots 并存，不引入“当前活动源”。

2. **WebDAV 身份**
   - 远端视频 `songId` 固定为 `video:webdav:<sourceId>:<source-relative-path>`。
   - `source-relative-path` 相对 WebDAV base URL，包含用户选择的根目录，统一 NFC 与 `/`。
   - 本地视频 `songId` 继续是 `video:<root-relative-path>`；`@okashi/core` 提供唯一的
     拼接 / 解析 / 展示剥离实现。

3. **配置与凭据**
   - `settings.json` 只保存 `id/label/baseUrl/username/roots`。
   - 密码按 source id 存入 `data/webdav-credentials.bin`，整体经 `safeStorage` 加密；
     不进入 GET 响应、日志、URL 或 `settings.json`。
   - 只接受 `http:` / `https:`，拒绝 URL userinfo、query、fragment 与远端路径 traversal。

4. **扫描与索引**
   - 适配器位于 `packages/indexer/src/webdav/`，使用 Node `fetch` + `fast-xml-parser`，
     不新增 package；Main 与 worker 共用同一实现。
   - PROPFIND 只使用 `Depth: 0/1`，解析 207 的成功 `propstat`；目录并发 4–6。
   - 网络扫描在 SQLite 写锁之外完成，快照完成后再短事务提交。
   - `song_state` 增加 `source_id`、`remote_text_path`、媒体/字幕 ETag、Last-Modified
     与字幕内容哈希；本地行保持 `source_id = NULL`。
   - 首选字幕缓存到 `data/webdav-cache/<sourceId>/`，键含 source、远端路径与 validator。
   - 远端来源不可达时标记 unavailable 并豁免删除；只有显式移除来源才删除其行与缓存。

5. **播放**
   - `/api/video-file` 仍是 renderer 的唯一视频字节入口。
   - Main 使用 Basic Auth 发起 Range GET，要求上游返回 `206` 并保留
     `Content-Range` / `Content-Length`；服务器忽略 Range 时显式失败，不下载整文件。
   - 同 origin 重定向保留 Authorization；GET 跨 origin 只允许去掉 Authorization 后跟随，
     Range 保留；PROPFIND 跨 origin 直接拒绝。
   - 客户端断开时 abort 上游请求。

6. **兼容与回退**
   - 本地视频、音频、歌词扫描与播放行为不变。
   - WebDAV 失败不阻塞本地来源；应用启动时的远端增量是后台任务。
   - CLI 遇到 WebDAV 来源时显式失败，不静默只扫本地目录。

## 被否决的方案

| 方案 | 否决理由 |
| --- | --- |
| 把 WebDAV URL 放进 `videoDirs` | 现有扫描器与路径解析把目录当本地文件系统路径，会产生第二套真相 |
| 依赖 RaiDrive / 盘符探测 | 用户明确要求不依赖挂载软件；盘符与 ProviderName 不是稳定身份 |
| Renderer 直连 WebDAV | 凭据会进入 renderer，且无法统一处理 Range / 302 / 断开 |
| 下载完整视频到本地缓存 | 与 ADR-0028 的直放边界冲突，容量与首播等待不可接受 |
| 新增通用远程来源 / JobRegistry | 违反 ADR-0038；本期只需要视频专用路径 |

## 后果

- 新增依赖只有 `fast-xml-parser`（解析 207）；HTTP、认证、重定向、Range 与取消仍由项目适配器控制。
- 远端字幕有受控本地缓存；视频字节不缓存、不转码。
- 第一版不覆盖 NTLM / Negotiate / Windows IIS 专有认证，也不实现远端目录监听或自动轮询。
