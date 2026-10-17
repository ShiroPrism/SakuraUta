# 修复网易云扫码登录设备会话指纹

## Goal

修复网易云扫码登录在手机 App 授权阶段被提示“检测到当前设备环境异常，本次操作已拦截”的协议指纹问题。用户价值是恢复桌面端网易云账号连接，使扫码成功后可读取账号与个人歌单。

## Background

- 二维码内容正确：当前实现与 SPlayer-Next 都使用 `https://music.163.com/login?codekey=<unikey>`，`type=3`；问题不在二维码渲染或编码。
- 当前设备 ID 每次请求重新生成：`packages/music-import/src/providers/netease-session.ts:132` 生成 32 位十六进制 ID，`:137-142` 每次调用 `deviceCookie()` 都换新 ID。
- 二维码创建与轮询因此使用不同设备身份：`:291` 每请求临时拼接设备 Cookie，`qrCreate` 在 `:345-351`、`qrCheck` 在 `:354-364`。
- eapi 请求体缺少客户端 `header`，只有 HTTP `Cookie`；域名固定为 `music.163.com`，见 `:150-159`、`:289-309`。
- SPlayer-Next 的对照行为是：52 位大写十六进制设备 ID 在进程内稳定复用；eapi 请求体 `header` 与 Cookie 使用同一组设备字段；域名使用 `interfacepc.music.163.com`。
- 只读探针显示两套请求形状都能返回 `unikey=200`、`qr-check=801`，说明拦截发生在手机端授权/风控阶段，而不是创建或轮询接口直接报错。最终修复效果必须通过手机扫码 A/B 验证，不能仅凭接口状态断言。

## Requirements

- R1：同一 `NeteaseSessionClient` 生命周期内使用稳定的 52 位大写十六进制设备 ID；二维码创建、轮询、登录态查询和续期必须复用同一身份。
- R2：每次 eapi 请求的加密 body 必须包含 `header`；`header` 与 HTTP Cookie 中的 `deviceId`、`os`、`osver`、`appver`、`channel` 必须一致。
- R3：`requestId` 可以每请求变化；不得因为刷新请求 ID 而刷新设备 ID。
- R4：eapi 请求域与客户端指纹对齐可成功的桌面客户端形状，使用 `https://interfacepc.music.163.com` 和 PC 指纹。
- R5：保持现有账号会话职责边界；不引入 CLI 子进程、不增加第二套会话实现、不把 Cookie 写入日志或错误消息。
- R6：更新离线测试，覆盖设备 ID 稳定性、二维码创建/轮询身份一致、加密 body 含 `header`、header/Cookie 一致及 Cookie 不泄露。

### Technical Notes

- 设备身份是会话客户端的实例状态，不是每次请求的临时值。构造器可接受 `deviceId` 注入以便确定性测试；缺省时生成一次。
- `encodeEapi` 保持为纯编码函数，由调用方传入完整 body；设备 header 的构造集中在会话客户端内部，避免测试与生产各自拼一套。
- 会话 Cookie 只保存服务端下发的凭据字段；设备字段在发送时合并，不覆盖服务端下发的同名字段时需明确优先级并保持一致。

## Out of Scope

- 不新增 Cookie 登录、手机号登录或其他登录方式。
- 不实现 `MUSIC_A` 匿名注册或 `NMTID` 缓存；除非后续手机端验证证明它们是必要前置条件。
- 不修改二维码 SVG 渲染、账号 UI 或歌单业务逻辑。
- 不复制 SPlayer-Next 的 AGPL-3.0 源码；只参考公开接口行为并独立实现。

## Acceptance Criteria

- [x] AC1：一次 `qrCreate` 与随后多次 `qrCheck` 发出的 `deviceId` 完全相同，且均为 52 位大写十六进制。
- [x] AC2：不同 `NeteaseSessionClient` 实例可以生成不同设备 ID，但实例内不会因请求次数改变。
- [x] AC3：解密任一 eapi 请求后，body 存在 `header`，且 `header.deviceId/os/osver/appver/channel` 与 HTTP Cookie 对应字段一致。
- [x] AC4：`requestId` 仍为每请求新值，且不影响设备身份稳定性。
- [x] AC5：请求 URL 使用 `https://interfacepc.music.163.com/eapi/...`。
- [x] AC6：`pnpm --filter @okashi/music-import test` 与 `pnpm --filter @okashi/music-import typecheck` 通过。
- [x] AC7：`pnpm check:architecture` 通过；未引入新的架构豁免。
- [x] AC8：完成一次真实扫码验证，记录手机端是否仍出现环境异常；若仍被拦截，保留诊断结论且不得宣称已修复。

### AC8 验证记录（2026-10-18）

- 用户在真实手机网易云 App 扫码并确认登录成功，手机端未再出现“检测到当前设备环境异常，本次操作已拦截”。
- 桌面端 `/api/netease-auth/status` 返回 `loggedIn`，账号 `盲目占用`（`vipType: 110`）。
- 使用未缓存 VIP 曲目 `remote:netease:592650`（「緋色の空」）实测：`source_channel = netease-session`；播放器从 0 秒开始，完整播放至 255.493 秒结束，`error = null`。
- 另实测已缓存 VIP 曲目 `remote:netease:2111993059`（「命ばっかり」）可正常播放与跳转；取源优先路由证据以未缓存曲目为准。

## Open Questions

- 无阻塞规划问题。手机端实际放行属于外部风控结果，按 AC8 在实现后验证。
