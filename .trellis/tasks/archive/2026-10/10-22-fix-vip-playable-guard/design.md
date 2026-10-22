# 技术设计：修复登录态 VIP 曲目被队列守卫误拦

## 1. 结论与边界

根因不在取源链，而在**展示态把导入期的受限标记当成永久能力**：

```
remote_tracks.playable=0 (VIP)
  -> PlaylistView 映射 remote.audio='unavailable'
  -> toTrackQueueEntries 生成 playable=false
  -> App.vue 队列守卫直接拒绝
  -> /api/remote-audio 从未被调用
```

本次只修正这一条判定链。登录态段、匿名平台直试、gdstudio 回退、换源顺序、
缓存与本地下载行为均保持不变。

## 2. 语义拆分

现有 `playable` 同时承担两个不同问题：

1. **平台是否向匿名态提供完整音源**（导入期事实，写入 `remote_tracks.playable`）；
2. **当前用户此刻能否发起播放请求**（运行期能力，取决于登录态、权益、通道与缓存）。

第二个问题不能在导入时定死。修复后：

- 数据库 `remote_tracks.playable` 保持原值，不迁移、不回填。
- 在线歌单详情仍可返回平台受限标记，供 UI 显示“VIP / 受限”提示。
- 队列条目不再把该标记当作绝对不可播；在线曲目统一允许发起播放请求。
- 真正的不可播由 `/api/remote-audio` 显式返回失败，播放器保留该曲并显示错误。

## 3. 展示态设计

`RemoteRowState.audio` 从三态扩为四态：

| 值 | 含义 | 用户文案 |
| --- | --- | --- |
| `local` | 已下载为本地 | 本地 |
| `online` | 未受限，可直接在线尝试 | 在线 |
| `restricted` | 平台标 VIP / 付费 / 版权受限，但当前可尝试取源 | VIP |
| `unavailable` | 已确认没有任何音源路径（例如未知平台） | — |

约束：

- `restricted` 不得再与 `cache='cached'` 冲突：缓存存在时仍显示可播放事实。
- `local` 优先于任何在线状态。
- VIP 曲目在登录态可用、未登录也可能通过 gdstudio 成功；因此文案用“VIP”表示限制来源，
  而不是“不可播”。
- `unavailable` 只保留给绝对不可发起的条目；当前远程行不会仅因 `playable=false` 进入该态。

队列映射：

```ts
playable: row.remote ? row.remote.audio !== 'unavailable' : true;
```

保持不变，但由于 VIP 不再映射为 `unavailable`，受限曲目自然进入播放请求。

## 4. 播放与失败语义

### 4.1 成功

`/api/remote-audio` 命中缓存或运行时解析成功：

- 缓存命中：本地 Range 流；
- 未命中：登录态 → 平台 → gdstudio → 换源；
- 成功后按既有后台缓存逻辑写入 `data/cache/remote-audio/`。

### 4.2 失败

取源全链失败：

- handler 返回 `502`（未知曲目仍为 `404`）；
- 播放器失败回滚并按既有跨页面 `PlaybackErrorToast` 显示；
- 曲目队列停在该项，不自动跳下一首；
- 不把失败写回 `remote_tracks.playable`，下一次点击仍可重试。

### 4.3 自动推进

自动推进遇到受限在线曲目时与手动点击相同：发起请求，失败则停住。不得为了“跳过失败曲”
而改变 ADR-0049 的“不可静默跳过”纪律。

## 5. 为什么不改数据库 / 不改取源链

| 备选 | 否决原因 |
| --- | --- |
| 登录后批量把 `playable=0` 改成 1 | 混淆导入期事实；退出登录后会错误宣称可匿名播放；还要维护账号变化回填 |
| 在队列守卫里识别 `remote:` 前缀 | 对所有远程曲目一律放行会绕过真正的绝对不可播判定，且把领域规则散进 App.vue |
| 播放前额外请求一次探测接口 | 增加一次网络往返和新端点；`/api/remote-audio` 本身已是权威判定 |
| 只改 PlaylistView、不改队列映射 | 队列映射仍会把受限态转成不可播，修复不完整 |
| 直接清空缓存 | 缓存不是根因；清缓存会破坏用户已有离线资源 |

## 6. 兼容性与风险

- **旧库**：无 schema 变更；`playable=0` 照旧可读。
- **未登录**：受限曲目现在会多打一次播放请求并显式失败，而不是瞬间提示“不可取源”。
  这是有意取舍：允许登录态与 gdstudio 的运行时成功路径。
- **API**：`RemotePlaylistDetailTrack.playable` 形状不变；只改 renderer 的映射语义。
- **缓存**：不改变缓存 key、Range 与 LRU；仅修正 UI 状态组合。
- **播放队列**：`TrackQueueEntry.playable` 语义统一为“是否绝对不可发起”；已有绝对不可播条目
  的行为不变。

## 7. 验证设计

### 自动断言

- `apps/desktop/tests/playback-queue-modes.test.mjs`
  - 受限在线行 → `remote.audio='restricted'` → 队列 `playable=true`；
  - `unavailable` → 队列 `playable=false` 与既有错误文案不回归；
  - 本地行恒为 `playable=true`。
- 新增纯函数测试（如有独立映射函数）钉住四态优先级：
  `local > restricted > online > unavailable`（实际按输入语义构造，不伪造互斥）。
- 若把 `restricted` 映射回 `unavailable`，至少一条新断言必须变红（对拍验证）。

### 实机回归

1. 启动 dev 桌面端，确认重启后 main 侧加载新代码。
2. 打开在线歌单「PJSK/世界计划/缤纷舞台 活动书下曲」，点击第 21 首：
   - 不再出现“该曲目不可取源”的前置拒绝；
   - `/api/remote-audio` 出现 `Range` 请求并返回 `206`；
   - 播放至结束，底栏标题与歌词联动正常。
3. 点击一首未缓存 VIP 曲（例如 `remote:netease:2051254513`）：
   - 允许发起请求；
   - 成功时正常播放并开始缓存；
   - 失败时停在该曲并显示显式错误，不跳到下一首。
4. 验证队列上一条 / 下一条、自动推进与缓存命中。
5. 退出账号后点击同一受限曲：显式失败可见；不崩、不静默。

### 命令

```bash
pnpm check:renderer
pnpm --filter @okashi/desktop build
pnpm check:architecture
```

## 8. 回滚形状

纯 renderer 映射修复时可单点回滚：

- 把 `restricted` 映射回 `unavailable`、队列自然恢复旧拦截；
- 不改数据库、不改缓存、不改取源链，因此无需数据回滚。

## 9. 测试边界

- `tests/` 中的用例必须环境无关，不读真实库、不访问网络。
- 真实曲目 ID 仅可用于任务记录与实机验收；自动测试用合成夹具。
