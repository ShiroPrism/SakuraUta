# WebDAV 视频源验证记录

日期：2026-11-16

## 静态与单测

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm typecheck` | PASS | `Scope: 10 of 11`，core/indexer/cli/desktop 等全部 Done |
| `pnpm test` | PASS | `Scope: 10 of 11`；indexer `105 pass`，core `65 pass` |
| `pnpm check:architecture` | PASS | 8 个 arch-gate `violations=0` |
| `pnpm check:library-roots` | PASS | 9 pass |
| `pnpm check:subtitle-pairing` | PASS | `allPass: true` |
| `pnpm check:renderer` | PASS | 473 tests，472 pass / 1 platform skip |
| `pnpm --filter @okashi/desktop build` | PASS | main / preload / renderer 均产出 |
| `pnpm package:desktop` | PASS | `SakuraUta-0.72.0-setup-x64.exe` 生成 |
| 改动文件 ESLint | PASS | 仅检查本次 diff / untracked 文件，exit 0 |

`pnpm lint` 全仓仍会被既有 `.trellis/.backup-2026-11-14T12-45-21/` 下的第三方脚本
（`document` / `window` no-undef 等）阻断；本次改动文件单独 ESLint 已通过。

## Fixture 实机烟测

使用 `OKASHI_TEST_USER_DATA_DIR` + 临时 `OKASHI_APP_ROOT`，fixture 为 8KB 视频与 ASS/SRT，
未读取 `Y:`，未下载整集视频。

| 检查 | 结果 | 证据 |
| --- | --- | --- |
| `/api/webdav/test` | PASS | `{ok:true,message:"连接成功"}` |
| `/api/webdav/list?path=/动画` | PASS | 返回 `/动画/Show` |
| 保存来源并重建 | PASS | processed=4（1 本地 + 3 远端），failed=0 |
| `GET /api/settings` | PASS | 来源有 `hasPassword:true`，无 `password` 字段 |
| `settings.json` | PASS | 不含 `password` 属性或 fixture 密码；`webdav-credentials.bin` 存在 |
| 搜索 | PASS | `こんにちは` 命中 `video:webdav:source-smoke-1111:动画/Show/01` |
| 字幕接口 | PASS | `/api/song-lines` 返回 1 行「こんにちは」 |
| Range 播放 | PASS | `/api/video-file` `Range: bytes=0-15` → `206`、`bytes 0-15/8192`、16 字节、`video/x-matroska` |
| 设置页 UI | PASS | 来源显示“Fixture / 可用 / 连接正常”，管理弹窗密码值为空且 placeholder 为“已保存；留空则不修改” |
| 目录浏览器 UI | PASS | 管理弹窗进入“选择 WebDAV 视频根目录”，显示“已选 2 个根目录”与 `/动画` `/资料` |
| 显式移除 | PASS | 来源、凭据文件、字幕缓存目录消失；DB 中 `source_id IS NOT NULL` 行数为 0，本地 1 条保留 |
| CLI 遇 WebDAV | PASS | 临时 root 执行 `node packages/cli/dist/cli.js index`，exit 1 并明确提示不支持 |

## 打包检查

- `apps/desktop/release/win-unpacked/resources/app.asar` 中存在
  `node_modules/@okashi/indexer/dist/webdav/client.js` 与 `fast-xml-parser`。
- 未在打包产物上重复执行一整套远端扫描/取消流程；开发态 index worker 与 fixture
  集成测试已覆盖扫描、增量、取消语义的上游链路。

## 真实 AList 复测（2026-11-16）

- 地址 `http://127.0.0.1:5244/dav`，Basic Auth：`/api/webdav/test` 返回连接成功，
  `/api/webdav/list` 可浏览 `/夸克网盘`。
- 用户反馈的根因：目录选择完成后来源仍只是 renderer draft，面板立即调用
  `preflight(sourceId)`，真实后端按设计返回“WebDAV 来源不存在”。
- 修复：UI 区分已保存来源与 draft；draft 显示“待保存”，不再请求 preflight；
  保存成功后持久化快照变化才自动检测。
- 保存 `推` 来源（具体剧集根目录）后重建：`totalSongs=1892`、`failedSongs=0`；
  其中远端 11 集，字幕缓存 11 份。
- `/api/song-lines` 返回 1753 行；`/api/video-file` 对第 1 集发
  `Range: bytes=0-15`，返回 `206`、`bytes 0-15/3320384233`、16 字节 body。
- 设置页刷新后显示“可用 / 连接正常”，不再出现“来源不存在”。
- 新增 `webdav-source-draft-state.test.mjs` 锁住“草案不请求 preflight、保存后才检测”的接线。
- 设置页来源区已拆为音乐文件夹 / 本地视频文件夹 / WebDAV 视频来源三张卡；音频与歌词
  宽屏并排，保存并重建为三卡之后的单一全局条。亮 / 暗主题均通过实机截图检查。
