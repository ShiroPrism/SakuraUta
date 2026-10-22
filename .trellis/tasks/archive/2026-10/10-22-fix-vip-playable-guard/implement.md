# 实施计划：修复登录态 VIP 曲目被队列守卫误拦

## 前置

- 先读根 `AGENTS.md`、`apps/desktop/AGENTS.md`、`.trellis/spec/frontend/index.md`。
- 修改前确认 `git status`；只碰本任务相关文件。

## 实施步骤

### 1. 提取并修正远程行映射

- 在 `apps/desktop/src/renderer/views/PlaylistView.vue`（或合适的纯函数工具）中把
  `RemotePlaylistDetailTrack` → `RemoteRowState` 的映射改为四态。
- 规则：
  - `localSongId` → `local`；
  - `playable=false` → `restricted`（不是 `unavailable`）；
  - 其他在线曲目 → `online`；
  - 只有无法构造有效在线身份时才为 `unavailable`。
- 更新 `SongListPanel.vue` 的文案与颜色：`restricted` 显示“VIP”，使用警示/品牌强调色，
  但不能使用“不可取源”语义。
- 更新 `useSongList.ts` 的 `RemoteRowState.audio` 注释与联合类型。

### 2. 固定队列守卫语义

- 保持 `toTrackQueueEntries` 的判据 `audio !== 'unavailable'`，补注释说明
  “受限只表示导入期事实，不得在点击前拦截”。
- 检查 `App.vue` 两个队列入口不需要业务改动；若需要仅补注释，不加第二套判定。
- 确认 `unplayableTrackMessage` 文案不改。

### 3. 回归测试

- 更新 `apps/desktop/tests/playback-queue-modes.test.mjs`：
  - `remote:restricted` 行以 `audio: 'restricted'` 映射成 `playable=true`；
  - `audio: 'unavailable'` 仍为 `playable=false`；
  - 既有错误文案仍逐字相等。
- 若新增纯映射函数，在 `apps/desktop/tests/` 增加四态映射用例，
  断言 `local` 优先、`playable=false` 进入 `restricted`。
- 做一次对拍：临时把 `restricted` 改回 `unavailable`，确认新用例变红，再恢复。

### 4. 文档与变更记录

- 新增 `change-log/0.53.1.md`（修订号，行为修正），记录：
  - 根因与 90 条受影响数据；
  - 四态映射与队列守卫语义；
  - 未登录时多一次显式请求的取舍；
  - 实机验收结果。
- 在 `docs/adr/0045-netease-account-connection.md` 增加带日期的修订注记：
  `playable=false` 是导入期受限标记，不得作为播放期绝对不可播判据；登录态运行时取源为裁决点。
- 如需更新 Trellis 前端规范，只记录“受限态 ≠ 不可发起”这一条；不复制完整实现细节。

### 5. 质量门

```bash
pnpm check:renderer
pnpm --filter @okashi/desktop build
pnpm check:architecture
```

包层改动检查：

```bash
pnpm typecheck
pnpm test
```

若只改 desktop renderer，按 `apps/desktop/AGENTS.md` 仍需跑 desktop build 与实机路径。

### 6. 实机验收

- 重启 dev 应用（main 侧若未改可不重启，但整页 reload 必须做，避免 HMR 陈旧装配）。
- 按 design.md §7 实机回归：
  - 第 21 首 VIP 曲从不被拦截到可播放；
  - 未缓存 VIP 曲可发起请求并成功/显式失败；
  - 队列上一条 / 下一条 / 自动推进与缓存命中；
  - 退出账号后的失败提示可见。
- 观察控制台零 error；记录 `/api/remote-audio` 的 `206` 与 `Content-Range`。

## 风险文件

| 文件 | 风险 |
| --- | --- |
| `apps/desktop/src/renderer/views/PlaylistView.vue` | 映射错误会让全部在线曲目都变成 restricted / unavailable |
| `apps/desktop/src/renderer/components/SongListPanel.vue` | 文案或颜色可能误报“不可取源” |
| `apps/desktop/src/renderer/composables/useSongList.ts` | 跨组件类型漂移 |
| `apps/desktop/src/renderer/utils/playbackQueue.ts` | 守卫放得过宽会连绝对不可播条目一起放行 |

## 完成判据

- [x] PRD AC1–AC6 全部满足。
- [x] 自动测试与构建门全绿。
- [x] 实机验证记录写入 change-log。
- [x] ADR-0045 修订注记落地。
- [x] 无新增 schema、无缓存清理、无第二取源实现。
