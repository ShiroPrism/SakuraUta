# 实施计划

## 执行顺序

- [x] 1. 在 `packages/music-import/src/providers/netease-session.ts` 中建立实例级设备身份与 PC 客户端字段。
- [x] 2. 构造请求级 header，并让加密 body 与 HTTP Cookie 使用同一字段表。
- [x] 3. 将 eapi 域名切换为 `https://interfacepc.music.163.com`，统一 UA/Referer/字段形状。
- [x] 4. 保持 `encodeEapi` 签名和会话 cookie 合并纪律不变。
- [x] 5. 更新 `packages/music-import/tests/netease-session.test.ts`：52 位 ID、跨请求稳定、header/Cookie 一致、requestId 变化、interfacepc URL。
- [x] 6. 运行包级测试与类型检查。
- [x] 7. 运行 `pnpm check:architecture`，确认无新增豁免。
- [x] 8. 构建桌面端并做一次真实扫码；记录手机端结果（桌面端构建与真实手机扫码均已完成）。

## 验证命令

```bash
pnpm --filter @okashi/music-import test
pnpm --filter @okashi/music-import typecheck
pnpm check:architecture
pnpm --filter @okashi/desktop build
```

## 风险文件

- `packages/music-import/src/providers/netease-session.ts`
- `packages/music-import/tests/netease-session.test.ts`

## 回滚点

- 第 1-4 步完成后先跑离线测试；失败则只回退该文件。
- 第 8 步若手机端仍拦截，不删除稳定设备身份修复；保留诊断记录并说明外部风控仍未放行。

## 执行记录（2026-10-18）

- 已完成稳定设备身份、header/Cookie 单一字段表、`interfacepc.music.163.com` 与 PC 指纹对齐；`encodeEapi` 签名和会话 cookie 合并纪律保持不变。
- 包级验证：`pnpm --filter @okashi/music-import test`（168/168）、`pnpm --filter @okashi/music-import typecheck`、`pnpm --filter @okashi/music-import build`、`pnpm --filter @okashi/desktop build` 均通过。
- 全仓验证：`pnpm typecheck`、`pnpm test`、`pnpm dev:cli -- search 愛` 冒烟均通过。
- 门禁：`pnpm check:architecture` 11/11，七条架构门禁 0 violations；目标测试 ESLint 通过。
- 协议探针：`qrCreate()` 返回 36 字符 key，`qrCheck()` 返回 801，未登录 `account()` 返回 null；旧域/新域及 header/无 header 变体均能创建二维码，无法据此证明手机端授权放行。
- 真实扫码（AC8）：用户已在手机网易云 App 完成扫码登录，未再出现环境异常拦截；桌面端状态接口返回 `loggedIn`，VIP 账号 `vipType: 110`。
- VIP 播放实测：未缓存曲目 `remote:netease:592650` 的 `source_channel = netease-session`，从 0 秒完整播放至 255.493 秒结束，`error = null`；已缓存曲目 `remote:netease:2111993059` 亦可正常播放与跳转。
