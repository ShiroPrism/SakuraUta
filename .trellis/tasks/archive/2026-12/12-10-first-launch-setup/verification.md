# 首次启动直达设置验证

清理旧首屏遗留后，桌面类型检查、首启路由与导航定向测试（12/12）、架构检查（14/14）、应用壳检查（6/6）及 `git diff --check` 通过。

## 2026-12-11 主进程一次性设置路由

最终架构没有独立首启界面。主进程在系统语言设置初始化后读取一次性标记，把普通设置页作为首窗口路由；窗口创建后异步、幂等地写入完成标记，写入失败只记录错误。renderer 不请求首启 HTTP 状态，正常重启继续恢复既有路由。

| 命令 | 结果 | 关键证据 |
| --- | --- | --- |
| `pnpm check` | PASS，exit 0 | ESLint / Prettier 全仓通过；`Scope: 10 of 11 workspace projects`；14/14 架构测试、8 组 `[arch-gate] violations=0 exemptions=0`；app icons 与 AGENTS 预算通过 |
| `pnpm test` | PASS（分项组合） | 9 个包测试套件均在前两次集合执行中通过：core 99、dictionary 18、tts 34、lyric-parser 68、music-import 172、nlp 154、search 58、indexer 142，CLI 明示尚无测试。并行桌面测试两次各仅 1 个 100ms 时序断言因跨文件 CPU 争用失败（137ms / 109ms）；将桌面测试文件串行后，`pnpm --filter @okashi/desktop test` exit 0：836/836，并通过全部 20 个 `corpus-revision` 场景。按主线要求未再盲目重跑整个聚合命令 |
| `pnpm check:search-recall` | PASS，exit 0 | 3/3；门禁词表、desktop candidates/wordLayer、CLI candidates 均与 golden 逐位一致 |
| `pnpm check:app-shell` | PASS，exit 0 | 6/6；7 个侧栏项、路由、绑定表、视图文件与主进程 `/settings` 注入一致 |
| `pnpm check:prototype-pages` | PASS，exit 0 | 5/5；路由契约、ViewId、死符号及禁区检查通过 |
| `pnpm check:theme-tokens` | PASS，exit 0 | 4/4；token 命名、`--color-base` 回归、内置档位与 body 基准文字色检查通过 |
| `pnpm package:desktop` | PASS，exit 0 | 9 个核心包和 desktop 构建通过；生成 `SakuraUta-0.96.0-setup-x64.exe`（145,837,564 bytes）与 `SakuraUta-0.96.0-portable-x64.zip`（185,366,107 bytes） |
| `pnpm check:packaged-desktop` | PASS，exit 0 | 全新 profile 打开 `#/settings` 并完成一次性标记；locale 为宿主 `zh-CN`；随包 IPADIC 状态与离线分词通过；工作区无 `data/dicts/lindera-ipadic` 副本；资源白名单与无个人数据检查通过 |

### 源码与行为断言

- 主进程顺序为 `initializeFirstLaunchState()` → 后端 bootstrap → `initOrReadUiLocale()` → 一次读取首启状态 → `createMainWindow({ initialRoute: '/settings' })` → `void completeFirstLaunch()`。
- `completeFirstLaunch()` 捕获并记录写盘错误，调用方不会因标记失败而延迟或取消设置页窗口。
- 纯函数 `appendInitialRouteHash()` 对 dev HTTP URL 和 packaged `file://` URL 都生成 `#/settings`；无初始路由时原样返回入口 URL。
- 窗口恢复使用不带初始 hash 的普通入口，renderer 继续从已保存路由恢复；正常重启不会被固定回设置页。
- `SettingsView.activeSection` 初值仍为 `library`，所以首个应用界面是普通设置页的媒体库分区。
- `pnpm dev:desktop:setup` 继续设置 `OKASHI_DEV_FIRST_LAUNCH=1`，隔离 workspace/userData，并保留 Vite `5174`、API `3002`、CDP `9223`。
- 删除残留扫描只在防回归测试的断言字符串中命中旧组件与旧 HTTP 名称；`apps/desktop/src` 无旧首启 import、路由、handler、类型或 composable。
- 首启标记失败测试验证 `completeFirstLaunch()` 不 reject，并继续由现有串行设置写队列保存其它字段。
