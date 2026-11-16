# WebDAV 视频源直连与索引支持 — 执行计划

> 状态：Reviewed（2026-11-16）。schema、身份与 Phase 0 验收项已锁定，可据此执行；
> 协议探针只允许调整适配器内部，不允许改远端 songId / 本地兼容语义。

## 启动前检查

1. 读 `prd.md`、`design.md`、`research/webdav-preflight.md`。
2. 复核 Phase 1 范围：只读、视频优先、一个 WebDAV 来源可含多个根目录。
3. 确认不把 URL 塞进 `videoDirs`，不在 renderer 保存凭据。
4. 确认本任务不包含远程音频/歌词、上传/删除/移动、自动轮询、转码。
5. 新增 ADR-0062；不新增 package、JobRegistry 或第二套扫描/搜索实现。

## 实施顺序

### Phase 0 — 协议探针

- [x] 在 `packages/indexer/tests/fixtures/` 建立可复用的本地 fixture WebDAV server。
- [x] 验证 PROPFIND Depth 1、207、propstat 失败、Unicode 路径、Basic Auth。
- [x] 验证 GET Range、206、Content-Range、302 同/跨 origin、Authorization 不跨 origin、忽略 Range。
- [x] 验证 Node `fetch` + `fast-xml-parser` 的编码、Abort 与连接复用行为；不满足才换实现。
- [x] 记录请求/响应证据到 `research/webdav-protocol-spike.md`。

### Phase 1 — 来源配置与 UI

- [x] 在 core 加 `WebDavSource` 类型、URL/root 归一化与 source-qualified songId helper。
- [x] `settings.json` 加 `webdavSources`；密码单独存 `safeStorage` 加密文件。
- [x] GET 设置返回 `webdavSources`（含 `hasPassword`），永不返回密码。
- [x] 增加 `/api/webdav/test`、`/list`、`/preflight` transport。
- [x] 实现连接表单、面包屑、目录浏览器、多选根目录。
- [x] 保存草稿与现有“保存并重建”流程合并，并接收显式 `removedWebdavSourceIds`；本地保存行为不变。
- [x] 处理认证失败、超时、路径不存在、只读服务器和取消。

### Phase 2 — 远端扫描与索引

- [x] 在 `packages/indexer/src/webdav/` 实现视频专用 scanner/adapter，保持本地 audio/lyrics 扫描不变。
- [x] 迁移 `song_state`：`source_id`、`remote_text_path`、媒体/字幕 validator、字幕内容哈希。
- [x] 抽出本地/远端共用的视频字幕配对纯函数；本地 `songId` 不变，远端用
  `video:webdav:<sourceId>:<source-relative-path>`。
- [x] 远端视频/字幕快照与本地扫描结果合并。
- [x] 实现 ETag/Last-Modified/size 增量判断；属性缺失按未知变化处理。
- [x] 实现字幕本地缓存（source + remote path + validator）；禁止 `/api/line-tokens` 每次直连 WebDAV。
- [x] 把 `index()` / `rebuild()` 网络扫描移出 SQLite 写锁；实现取消和扫描失败保护。
- [x] 实现 `unavailableSourceIds` 删除豁免；显式移除 source 才删除其行与缓存。
- [x] CLI 遇到 WebDAV source 时显式失败。

### Phase 3 — Range 播放

- [x] `resolveVideoSource()` 返回本地或 WebDAV 判别联合；`/api/video-file` 增加 WebDAV 分支。
- [x] Basic Auth、Range、206、302、Content-Range 处理和错误映射。
- [x] 客户端断开时 abort 上游。
- [x] 服务器忽略 Range 时显式报错/不支持 seek，不退化成完整下载。
- [x] 保持本地 `createReadStream` 分支逐字不变。

### Phase 4 — 验证与文档

- [x] 添加 fixture/单元/集成测试：Unicode、Basic Auth 失败、207、302/Range/206、忽略 Range。
- [x] 运行 `pnpm typecheck`。
- [x] 运行 `pnpm test`。
- [x] 运行 `pnpm check:architecture`。
- [x] 运行 `pnpm --filter @okashi/desktop build`。
- [x] 运行 `pnpm check:library-roots` 与 `pnpm check:subtitle-pairing`。
- [x] 在 OpenList/AList 本机 WebDAV 上做真实烟测；不下载整集。
- [x] 更新 ADR-0062 / change-log / 必要的 spec。

## 验证命令

```bash
pnpm typecheck
pnpm test
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

按影响范围追加：

```bash
pnpm check:library-roots
pnpm check:subtitle-pairing
```

## 回滚与数据安全

- 迁移前备份 `data/settings.json` 和索引数据库。
- 本地来源必须始终可用；WebDAV 故障不应阻止启动。
- source 扫描失败只标记 unavailable，不删除行。
- 用户显式移除 source 时二次确认，并只删除 source 所属数据。
- 若迁移/播放回归失败，回退 schema/代码后保留原始设置和本地索引。

## 验收门槛

- 所有 PRD acceptance criteria 通过。
- 本地现有行为无回归。
- 凭据泄露检查通过。
- 真实 OpenList/AList 烟测通过，且没有完整视频下载。
- 未实现内容明确记录为 Phase 2/后续，不混入本任务。
