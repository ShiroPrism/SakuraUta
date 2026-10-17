# 技术设计

## 架构边界

- 修改仅位于 `packages/music-import/src/providers/netease-session.ts` 及其离线测试。
- 不新增包、不新增跨进程通道、不引入 Electron 依赖；桌面端继续通过现有 `@okashi/music-import` API 使用会话客户端。
- 不复制 SPlayer-Next 代码。设备字段、域名和客户端指纹按公开协议行为独立实现。

## 设备身份模型

`DefaultNeteaseSessionClient` 持有：

- `deviceId`：构造时生成一次，52 位大写十六进制；测试可通过 options 注入固定值。
- `deviceProfile`：与 deviceId 绑定的 PC 客户端字段，包括 `os`、`osver`、`appver`、`channel`。
- `requestId`：每次请求重新生成，仅作为请求级字段。

二维码创建、轮询、账号查询、续期、登出和个人数据请求全部经过同一个 `request()`，因此共享实例级 deviceId。不同客户端实例可以有不同 deviceId，符合真实设备隔离。

## 请求形状

每次 eapi 请求按以下顺序构造：

1. 生成请求级 `requestId`。
2. 由实例级设备身份和会话凭据构造统一字段表。
3. 将字段表作为加密 body 的 `header`。
4. 将同一字段表序列化为 HTTP `Cookie`。
5. 调用 `encodeEapi(path, bodyWithHeader)`，使用 `interfacepc.music.163.com`。

字段一致性要求：

- `header.deviceId === cookie.deviceId`
- `header.os === cookie.os`
- `header.osver === cookie.osver`
- `header.appver === cookie.appver`
- `header.channel === cookie.channel`
- `requestId` 只影响请求级字段，不影响 deviceId

会话中已有的服务端字段（如 `MUSIC_U`、`__csrf`、`NMTID`）继续合并；设备字段以实例身份为准，避免服务端下发的旧设备字段改变二维码生命周期身份。

## 兼容性与安全

- `encodeEapi` 的公开签名不变，避免影响现有导出和调用方。
- `NeteaseSessionClientOptions` 增加可选 `deviceId`，保持向后兼容。
- 错误消息仍只含操作名和状态码，不记录 Cookie 或 header。
- 不改变扫码四态、会话持久化格式或桌面端 HTTP 契约。

## 验证策略

- 离线 stub fetch 解密 eapi body，断言 header 存在且与 Cookie 一致。
- 同一客户端连续 `qrCreate`/`qrCheck` 断言 deviceId 相同。
- 两个客户端断言 deviceId 可以不同。
- 断言请求 URL 使用 `interfacepc`。
- 运行包级测试、类型检查、架构门禁；最后在桌面端走一次真实扫码，记录手机端结果。

## 实现结果

- 已实现实例级 52 位大写十六进制 `deviceId`、请求级 `requestId`，以及 header/Cookie 共用的字段表。
- eapi 域、UA、Referer 与 PC 设备字段已对齐；`encodeEapi` 签名未变。
- 已补充离线回归测试，并完成包级测试、类型检查、构建、架构门禁与桌面端构建。
- 真实手机扫码已由用户验证成功；另以未缓存的 VIP 曲目确认实际取源通道为 `netease-session`，且可完整播放，见 `prd.md` AC8 验证记录。

## 风险与回滚

- 风险：网易服务端可能还要求 `MUSIC_A`/`NMTID` 或账号级风控状态；本设计先修复已确认的会话身份不一致，不把未验证字段混入变更。
- 风险：PC 指纹与现有 Android UA 混用可能产生新的不一致；实现时 UA、Cookie、header 必须统一为 PC 形状。
- 回滚：仅回退本任务对 `netease-session.ts` 和测试的修改，不影响已持久化会话文件。
