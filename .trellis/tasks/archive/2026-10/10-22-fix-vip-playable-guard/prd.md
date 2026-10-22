# 修复登录态 VIP 曲目被队列守卫误拦

## Goal

已登录网易云 VIP 账号时，在线歌单中的 VIP 曲目应能通过运行时登录态取源正常播放；导入时记录的
`playable=false / unplayable_reason='vip'` 只表示“平台未向匿名态提供完整音源”，不得被解释为
“永久不可播”并在点击前拦截。

## Background

- 用户截图中在线歌单「PJSK/世界计划/缤纷舞台 活动书下曲」第 21 首
  `君の夜をくれ (feat. 宵崎奏&朝比奈まふゆ&東雲絵名&暁山瑞希&巡音ルカ)` 的“音频”列为 `—`，
  点击后提示“无法播放……该曲目不可取源”。
- 本地库 `remote_tracks` 中该曲（`remote:netease:2083741892`）为
  `playable=0 / unplayable_reason='vip' / source_channel='gdstudio'`。
- 当前账号 `/api/netease-auth/status` 为 `loggedIn`，账号 `盲目占用`，`vipType=110`。
- 直接请求 `/api/remote-audio?songId=remote%3Anetease%3A2083741892` 返回 `206`，
  `Content-Range` 为 `bytes 0-1/26163396`，证明登录态运行时取源可拿到完整音源。
- `PlaylistView.vue` 把 `playable=false` 映射成 `remote.audio='unavailable'`；
  `playbackQueue.ts` 再由该展示态生成 `TrackQueueEntry.playable=false`；
  `App.vue` 的两个队列播放入口因此在调用 `/api/remote-audio` 之前直接拒绝。
- 当前库中共有 90 条 `playable=0` 的 VIP 曲目（53 条 `netease-session`、37 条 `gdstudio`），
  均可能被同一守卫误拦。
- 既有 ADR-0043/0045 已确认：`playable=false` 的门禁只用于“跳过匿名原平台直试，避免拿到 30 秒
  试听片段”；登录态段仍在取源链最前，匿名/gdstudio 链路保持不变。

## Requirements

### R1 队列守卫语义

- `TrackQueueEntry.playable` 只表达“该条目是否绝对不可发起播放”，不得把在线歌单的
  `playable=false` 直接映射成 false。
- 在线歌单的 VIP / 付费 / 版权受限曲目点击后应进入正常播放请求，由 `/api/remote-audio`
  的运行时取源返回成功或显式失败；失败信息仍必须可见，不得静默跳曲。
- 本地曲目的既有可播判定保持逐字不变。

### R2 展示语义

- 在线歌单“音频”列不得再把 `playable=false` 显示成“不可取源”的 `—`。
- 该列需要区分“已下载为本地 / 可在线尝试 / 已缓存但当前不可播”这三种用户可理解的状态；
  VIP 受限但有缓存字节的曲目不得显示成互相矛盾的“不可取源 + 已缓存”。
- 不改变导入页预览行的“平台标 VIP”文案与计数，本次只修正已导入歌单的播放入口与展示。

### R3 取源与缓存

- 登录态仍优先；未登录或无权益时继续按既有链回退，既有匿名、gdstudio 与换源顺序不变。
- 若运行时取源失败，播放器必须停在该曲并显示显式错误；不得自动跳到下一首。
- 缓存命中仍可直接流式播放；缓存失败或不存在时仍按现有 `/api/remote-audio` Range 代理行为处理。

### R4 兼容与回归

- 不新增数据库迁移；旧库中的 `playable=0` 保持原值，由运行时取源裁决是否可播。
- 不新增第二套播放 URL、第二套歌单模型或第二套取源实现。
- 修复后在线歌单点击、队列点击、自动推进与手动上/下一首均遵守同一套守卫语义。

## Acceptance Criteria

- [x] AC1：已登录 VIP 时点击 `君の夜をくれ`（`remote:netease:2083741892`）不再被前端队列守卫拦截；
  `/api/remote-audio` 返回 `206` 并可从 0 秒播放到结束。
- [x] AC2：同一曲目在队列 UI 中显示为可在线尝试（非 `—`），且“缓存”列不再与音频状态矛盾。
- [x] AC3：未登录时点击同一受限曲目仍进入播放器，并按既有匿名 / gdstudio 链取源；
  本次实机确认未缓存 VIP 曲可正常播放，且不会静默跳曲。用户已确认“继续匿名可播”为预期语义。
- [x] AC4：本地曲目与既有 `remote.audio='unavailable'` 的绝对不可播条目仍被正确拦截；
  现有队列不可取源报错行为不回归。
- [x] AC5：曲目队列的点击、自动推进、上一条/下一条均以同一语义处理受限在线曲目。
- [x] AC6：`pnpm check:renderer`、`pnpm --filter @okashi/desktop build` 与
  `pnpm check:architecture` 通过；实机回归在线歌单播放、切歌、缓存命中与错误提示。

## Out of Scope

- 不改变 VIP 判定本身，不把头信息列入数据库的 `playable` 回写为 true。
- 不开发新的音质选择、账号切换、外部平台凭据或浏览器模式第二实现。
- 不修改导入页的预览文案与失败分类统计。
- 不删除现有缓存，不为本次修复强制清空用户缓存。

## Open Questions

- 无。

## Notes

- Keep `prd.md` focused on requirements, constraints, and acceptance criteria.
- Lightweight tasks can remain PRD-only.
- For complex tasks, add `design.md` for technical design and `implement.md` for execution planning before `task.py start`.
