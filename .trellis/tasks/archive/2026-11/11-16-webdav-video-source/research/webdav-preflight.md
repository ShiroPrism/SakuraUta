# WebDAV 视频源调研记录

## 结论

用户希望“不安装 RaiDrive 也能直接使用 WebDAV 视频”。这不是给播放器加一个 URL 输入框；WebDAV 必须参与目录扫描、身份、字幕读取、索引写入和 Range 播放。Phase 1 应只做**只读、视频优先**的来源。

## 现有代码硬假设

- `videoDirs` 经过 `path.resolve` 并被当作本地绝对路径：`packages/core/src/workspace-settings.ts:19`、`apps/desktop/src/main/services/workspaceConfig.ts:422`。
- 扫描器直接 `readdir/stat/path.join`：`packages/indexer/src/scanner.ts:437`。
- 视频 ID 只有 `video:<相对路径>`，不同来源同名会碰撞：`packages/indexer/src/scanner.ts:637`。
- `song_state` 保存本地路径；增量比较 path/mtime/size：`packages/indexer/src/index.ts:597`。
- 播放端 `stat` + `createReadStream`：`apps/desktop/src/main/handlers/mediaHandlers.ts:178`。
- 字幕读取直接读本地文件：`apps/desktop/src/main/services/fileResolver.ts:484`。
- 索引写锁横跨整个扫描：`packages/indexer/src/index.ts:414`。
- `fs.watch` 不能观察 WebDAV：`apps/desktop/src/main/services/libraryIndexer.ts:497`。
- CLI 只读本地 `videoDirs`，远端 source 不能静默忽略：`packages/cli/src/cli.ts:315`。

## WebDAV 要求

- 使用 `/dav/`，Basic Auth 为首要兼容路径；OpenList/AList 均支持。
- `PROPFIND` `Depth: 1`，不要 `Depth: infinity`；检查 `207 Multi-Status` 的 `propstat`。
- GET Range 必须保留 206/Content-Range/Accept-Ranges；忽略 Range 时不能假装可 seek。
- 302 不能把 Authorization 转发到不同 origin。
- 远端离线/超时不能触发删除；显式移除 source 才能删。
- 字幕按 source + ETag 缓存在本地，否则 `/api/line-tokens` 会频繁走网络。
- 远端列表扫描应限制并发和提供取消；不能用 `fs.watch`，先手动/启动增量。
- 元数据超时 15–30 秒；播放用首字节/空闲超时，不用总时长超时。

## 客户端选择

建议使用 `webdav@5.11` 作为 Node 侧传输（MIT、TypeScript、ESM、Basic/Digest、`getDirectoryContents`、`customRequest`），再用一个薄适配器封装：

- `list` / `stat` / `readText` / `openRange`
- 统一超时、AbortSignal、并发池、Agent 复用
- 不把 `webdav` 的返回对象泄漏到领域层

如果要加新 package 或改变依赖层级，先按 ADR-0038 记 ADR，不要把客户端塞进 renderer 或 core。

## UX 要求

WebDAV 没有原生 Windows 文件夹选择器，必须做应用内浏览器：

- 连接表单：URL、用户名、密码、测试连接。
- 目录浏览：面包屑、目录列表、进入子目录、刷新、返回。
- 根目录多选；已选摘要；失败时可切回本地文件夹。
- 不引入“当前活动源”第二状态；所有根目录聚合扫描。
- 本地保存仍是“保存并重建”；远端扫描显示进度/取消。

## 风险

- 身份碰撞与本地/远端路径语义。
- 远端扫描时间和索引锁。
- 字幕网络 I/O 与缓存一致性。
- 远端临时失败导致误删。
- 302/跨 origin 认证泄漏。
- 现有产品只索引“有可配对字幕的视频”，不是完整视频目录。
- CLI 和 watcher 不能直接复用。

## 参考

- WebDAV RFC 4918: https://www.rfc-editor.org/rfc/rfc4918.html
- HTTP Range RFC 9110: https://www.rfc-editor.org/rfc/rfc9110.html
- OpenList WebDAV: https://doc.oplist.org/guide/advanced/webdav
- AList WebDAV: https://alistgo.com/guide/webdav.html
- webdav npm: https://www.npmjs.com/package/webdav
