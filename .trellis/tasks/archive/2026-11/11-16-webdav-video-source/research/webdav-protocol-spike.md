# WebDAV Phase 0 协议探针结果

日期：2026-11-16

## 结论

采用 Node 内置 `fetch` + `fast-xml-parser`，不引入 `webdav@5` 客户端。

理由：

- `fast-xml-parser` 在 `removeNSPrefix: true` 下可直接解析 DAV 命名空间；单 `propstat`
  返回对象、多 `propstat` 返回数组，适配器只需做一次数组归一。
- `fetch` 自带 keep-alive / 连接池，`AbortSignal` 可同时覆盖元数据超时与扫描取消。
- 重定向使用 `redirect: 'manual'` 可逐跳控制：同 origin 保留 Authorization；
  GET/HEAD 跨 origin 时去掉 Authorization、保留 Range；PROPFIND 跨 origin 直接拒绝。
- 响应体是 Web Stream，Main 可经 `Readable.fromWeb()` 与 Node response 管道连接，
  worker 可直接 `text()` 读取字幕，不需要第二套 HTTP 实现。

## Fixture

- Source: `packages/indexer/tests/fixtures/webdav-server.ts`
- Probe: `packages/indexer/tests/webdav-protocol-spike.test.ts`
- Fixture 根：`http://127.0.0.1:<port>/dav`
- 覆盖资源：`/动画/Show/01.mkv`、`/动画/Show/01.ja.ass`、`/动画/Show/01.chs.srt`、
  `/动画/Show/Sub/02.mp4`、`/资料/動画/03.mkv`

## 实测

| 项目 | 结果 | 证据 |
| --- | --- | --- |
| PROPFIND `Depth: 1` + `207 Multi-Status` | PASS | 5 个 response，Unicode href 可解码，文件 ETag 可读 |
| `Depth: infinity` | PASS（fixture 拒绝 400） | 适配器不需要、也不会发送 infinity |
| Basic Auth 失败 | PASS（401） | 不带/错误 Authorization 均 401，响应无凭据回显 |
| `propstat` 部分失败 | PASS | 失败属性进入 404 propstat，客户端只消费 200 propstat |
| GET `Range: bytes=10-19` | PASS | `206`、`Content-Range: bytes 10-19/8192`、10 字节 body |
| 服务器忽略 Range | PASS | fixture 显式 `200`、`Accept-Ranges: none`；客户端必须按不可 seek 报错 |
| 同 origin 302 | PASS | 相对 Location 可解析，方法/Range 由适配器保留 |
| 跨 origin 302 | PASS | 第二 origin 收到 Range，但未收到 Authorization |

## 实现约束

- 不得把完整 URL、Authorization 或 query 写入日志。
- PROPFIND 不跨 origin 跟随；媒体 GET 可跨 origin 去掉 Authorization 跟随。
- 单 `propstat` / 数组两种 XML 形状必须统一归一。
- 没有 ETag / Last-Modified 时按“未知”，不得与旧 NULL 判等。
