# WebDAV 视频源直连与索引支持 — 技术设计

> 状态：Reviewed（2026-11-16）。以下 schema、身份与 Phase 0 探针项作为开工基线；
> 协议探针若推翻传输实现，只允许替换适配器内部，不改对外身份与存储语义。

## 1. 设计目标

把 WebDAV 作为**只读视频来源**接入现有索引、搜索和播放链路，同时保持本地来源兼容。不要把它做成操作系统挂载，也不要在 renderer 里直接访问 WebDAV。

核心边界：

- 本地路径继续是本地路径；WebDAV 不伪装成本地文件。
- 视频字节只经 Main 进程的 Range 代理。
- 远端源不可用时不得误删索引。
- 凭据只在 Main 进程中解密和使用。

## 2. 来源模型

设置中增加非秘密来源描述：

```ts
interface WebDavSource {
  id: string;
  label: string;
  baseUrl: string;       // 例如 http://127.0.0.1:5244/dav
  username: string;
  roots: Array<{
    remotePath: string;  // 相对 baseUrl 的路径，例如 /夸克网盘/アニメ
    enabled: boolean;
  }>;
}
```

- `settings.json` 只保存 `id/label/baseUrl/username/roots`，不保存密码。
- 密码统一存入 `data/webdav-credentials.bin`，整体经 `safeStorage` 加密，以 `source.id`
  为键；不设 `credentialRef` 这层冗余间接。加密不可用时拒绝保存非空密码，不降级明文。
- 设置读取面只返回 `hasPassword`，不返回用户名以外的凭据字段，也不返回密码。
- 不根据 `Y:` 盘符、RaiDrive ProviderName 或 UNC 路径推断来源。
- `videoDirs` 继续表示本地目录；WebDAV 根目录使用独立的 source-qualified 配置，不把 URL 塞进 `videoDirs`。
- `baseUrl` 只允许 `http:` / `https:`，拒绝 userinfo、query 与 hash；末尾斜杠归一化。
- `roots[].remotePath` 使用相对 base URL 的 POSIX 路径，拒绝 `..`、反斜杠与控制字符。

## 3. 身份与数据库

远端视频必须和本地视频区分：

- 远端 `songId`：`video:webdav:<sourceId>:<source-relative-path>`。
  `source-relative-path` 是相对 baseUrl 的去扩展名路径（含所选根目录），统一 NFC + `/`；
  它同时解决同一来源多个根目录下同名相对路径的碰撞。
- 本地 `songId` 保持 `video:<relative-path>` 不变，避免现有索引和用户数据迁移。
- `@okashi/core` 提供唯一的 `buildWebDavVideoSongId()` / `parseWebDavVideoSongId()`；
  `stripMediaPrefix()` 对远端视频返回 source-relative path，绝不把 source id 或 `webdav:`
  前缀泄漏到界面。
- `song_state` 迁移列固定为：
  - `source_id TEXT`：本地 / 旧行为 `NULL`；WebDAV 为 source id。
  - `remote_text_path TEXT`：首选字幕相对 baseUrl 的路径；本地为 `NULL`。
  - `media_etag TEXT` / `media_last_modified TEXT`：媒体侧 ETag / HTTP Last-Modified。
  - `text_etag TEXT` / `text_last_modified TEXT`：首选字幕侧 ETag / HTTP Last-Modified。
  - `text_content_hash TEXT`：字幕内容 SHA-256，作为无 validator 时的变化判据。
- `media_path` 在远端行保存相对 baseUrl 的媒体路径；`text_path` 保存本地字幕缓存文件路径。
  两者都不保存完整 URL、凭据或临时签名。
- 所有新列均可空或带默认值，迁移只 `ADD COLUMN`，本地行不需要重建即可继续使用。
- 不把 WebDAV 原始 URL 持久化到 `song_state`；URL、302 和临时签名只存在于运行时。
- 增加 `(source_id, media_path)` 索引，用于来源删除、离线删除豁免和播放解析。

## 4. WebDAV 适配器

适配器落在 `packages/indexer/src/webdav/`（Node 可导入、worker 与 Main 共用），不新增
package，也不把 Electron / safeStorage 带进包内。凭据由 Main 解密后以内存参数传入。

```ts
list(path): Promise<RemoteEntry[]>
stat(path): Promise<RemoteStat>
readText(path): Promise<string>
openRange(path, range, signal): Promise<RemoteRangeResponse>
```

要求：

- PROPFIND 只请求 `resourcetype`、`getetag`、`getlastmodified`、`getcontentlength`、`getcontenttype`。
- 逐层 `Depth: 1`，禁止 `Depth: infinity`。
- 解析 `207 Multi-Status` 时必须检查 `propstat` 失败。
- Basic Auth 为首要兼容路径；暂不支持 NTLM/Negotiate。
- 使用 Node 内置 `fetch` / Undici 连接池；目录扫描并发限制 4–6，字幕读取不另起池。
- 每次扫描有父级 `AbortController`；元数据请求 15–30 秒超时；播放使用首字节/空闲超时，不设总时长超时。
- 302/307/308 手动逐跳处理：同 origin 保留 Authorization；GET/HEAD 跨 origin 时只允许
  在不带 Authorization、保留 Range 的情况下跟随；PROPFIND 跨 origin 直接拒绝。
- 若服务器忽略 Range，显式标记不可 seek，不退回完整下载。
- XML 使用小型依赖 `fast-xml-parser`（只负责解析 207），HTTP、重定向、Abort 和 Range 由
  适配器自己持有；Phase 0 必须用 fixture 验证，不把 `webdav@5` 的返回对象泄漏到领域层。
- 新增 ADR-0062 记录“视频来源扩展为受控 WebDAV、仍不落视频字节缓存”的决策；
  只增加依赖，不新增 package 或通用任务抽象。

## 5. 扫描与索引

扫描流程：

1. 读取 source roots 和凭据（只在 Main/worker 内存中）。
2. 并发逐层枚举目录（每目录 `Depth: 1`），生成远端快照。
3. 复用现有视频/字幕配对纯函数选取首选字幕；按
   `sourceId + remoteTextPath + ETag/Last-Modified` 生成缓存键，读取到
   `data/webdav-cache/<sourceId>/`。
4. 在写锁之外完成快照和缓存。
5. 在短事务中提交索引；以扫描 generation/tombstone 判断删除。
6. 来源不可达时整体标记 unavailable，不执行删除。

现有索引器只持有本地路径假设，不能直接复用 `fs.readdir/stat`。视频配对逻辑抽成
`scanner.ts` 的纯函数，本地扫描与 WebDAV 扫描共用；不要引入通用 JobRegistry 或第二套搜索。
`index()` / `rebuild()` 的网络扫描必须移到 `withIndexWriteLock()` 之外，快照完成后再持锁提交。

远端属性缺失时按“未知 = 必须重查”处理，不允许把 `NULL == NULL` 当作未变化。
来源离线时用 `unavailableSourceIds` 豁免该来源的删除；显式移除 source 时单独删除
`song_state` / `song_lyrics` / `lyric_tokens` / `song_subtitles` 与字幕缓存目录。

## 6. 播放

`/api/video-file` 保持唯一入口：

```text
renderer -> /api/video-file?songId=...
main -> 查媒体身份
  local  -> createReadStream
  webdav -> openRange + Basic Auth
main -> 206 / Content-Range / Accept-Ranges
```

必须处理：

- 客户端关闭时销毁上游 body。
- 上游 401/403/404/超时显式返回可诊断错误。
- 不把 Authorization 或完整签名 URL 写入日志。
- 远端 MIME 不作为唯一依据；响应 `Content-Type` 优先按已有 `getVideoMimeType` 逻辑。

## 7. UI

不增加新的 IPC 业务面。WebDAV 目录操作走 HTTP-first：

- `POST /api/webdav/test`
- `POST /api/webdav/list`
- `POST /api/webdav/preflight`
- 来源的保存与本地目录一起走 `POST /api/settings/library`：请求包含
  `webdavSources` 与显式 `removedWebdavSourceIds`。密码只在该 POST 中出现；编辑已有来源时
  省略密码表示沿用 safeStorage 中的旧值。

设置页：

- “本地文件夹”和“WebDAV”两个入口。
- WebDAV 对话框两步：连接 → 选择目录。
- 面包屑、目录行、进入子目录、选择一个/多个根目录、已选摘要。
- 默认没有全局“活动源”；全部根目录聚合扫描。
- 连接失败提供明确错误和“改用本地文件夹”。

## 8. 失败与回退

- 远端离线：显示 offline，保留已索引条目，不阻塞本地来源。
- 首次扫描失败：保留上次成功索引，不把扫描失败解释为文件消失。
- 显式移除来源：二次确认后删除其歌曲和字幕缓存。
- 用户仍可使用本地目录或外部挂载作为回退路径。
- CLI 遇到 WebDAV source 必须显式失败，直到 CLI 也支持远端 source。

## 9. ADR / 规范

新增 ADR-0062，并明确修订：

- ADR-0028：视频来源从纯本地扩展为受控 WebDAV 来源，但仍不转码/不 remux/不落视频字节缓存。
- ADR-0038：来源适配器不得演变为通用 JobRegistry；新 package/传输层必须先论证。
- ADR-0042：远程音频的用户数据表/投影模式可作为参考，但视频身份和扫描边界不同，不直接复用。

## 10. 验证策略

- Fixture WebDAV server：PROPFIND/207、Unicode/中文路径、Basic Auth、302、Range/206、忽略 Range。
- 单元测试：XML 属性缺失、ETag 比较、source id/路径归一化、离线不删除、取消。
- 集成：本地/远端混合扫描、搜索结果、字幕缓存、Range 播放。
- 真实烟测：OpenList/AList 本机 WebDAV；只播一个短视频，不下载整集。

Phase 0 探针结果写入 `research/webdav-protocol-spike.md`，至少包含：请求方法、状态码、
关键响应头、Authorization 是否被跨 origin 重定向带走，以及所选传输依赖的结论。
