# 首次启动路由契约

## 产品决策

首次启动直接使用普通设置页。系统语言可自动初始化界面语言，随包 IPADIC 可提供基础日语分词，进一步的词典与媒体库配置已有固定入口。单独的配置页面会重复这些操作，并增加进入应用前的确认步骤。

## 触发范围

全新工作区、上次启动在标记落盘前退出，或显式启用 `OKASHI_DEV_FIRST_LAUNCH=1` 的未打包预览，首次主窗口直接加载设置页。没有独立配置页、启动门、跳过状态或提醒横幅。

## 状态与启动顺序

1. 主进程先于其它启动期设置写入初始化 `data/settings.json`。没有设置文件时写入系统语言归一结果和 `firstLaunch: { completed: false }`；已有文件保持原样。
2. 后端完成启动初始化并执行 `initOrReadUiLocale()` 后，主进程读取一次性首启状态。`completed: false` 或无设置文件时选择初始路由 `/settings`；已有设置缺少 `firstLaunch` 时按旧版配置正常启动。
3. 主进程用纯 URL 追加函数把 `#/settings` 加到 dev HTTP URL 或 packaged `file://` URL，然后创建主窗口。renderer 不请求首启 HTTP 状态。
4. 窗口创建后异步、幂等地把 `firstLaunch.completed` 写成 `true`。写入失败只记录错误，不回滚本次设置页路由，也不阻止窗口显示。

## 路由与恢复

- 设置页是普通顶层路由 `/settings`。`SettingsView.activeSection` 初值为 `library`，因此首屏直接显示媒体库分区。
- 已有工作区和完成标记为 `true` 的后续启动不注入初始 hash；`router.ts` 继续从本地导航记录恢复用户上次所在页面。
- 窗口崩溃恢复加载不带初始 hash 的普通 renderer 入口，随后同样从已保存路由恢复，不得把整个进程固定回设置页。
- renderer 组合根不保留首启状态、提醒或设置分区跳转请求。设置分区仍是非路由界面。

## 默认值与设置内容

- 新配置以 Electron 系统语言经 `normalizeOsLocaleToUiLocale` 映射到 `zh-CN`、`zh-TW`、`en` 或 `ja`，不支持的系统语言回退英语。已保存语言优先。
- renderer 首帧使用 `navigator.language` 的同一映射，`/api/settings` 返回后以持久化语言为准。主题默认亮色。
- 分词词典下载、选择、删除与恢复，媒体库目录、语言和主题全部在现有设置页完成。随包 IPADIC 的只读资源与可写工作区规则不变。

## 开发预览

- `pnpm dev:desktop:setup` 设置 `OKASHI_DEV_FIRST_LAUNCH=1`，每次进程启动都强制选择 `/settings`，即使预览工作区的标记已经完成。
- 预览继续使用隔离的 `data/.first-launch-preview/workspace` 与 Electron userData。
- renderer 固定使用 Vite `5174`，API 使用 `3002`，CDP 默认 `9223`；API 端口占用时终止预览，避免连接另一实例。

## 错误与兼容

| 情况 | 行为 |
| --- | --- |
| 标记写入失败 | 记录错误；本次仍打开设置页 |
| 已有设置缺少 `firstLaunch` | 视为旧版用户，正常启动并恢复上次路由 |
| `firstLaunch.completed: false` | 直接打开设置页，保留同文件中的其它设置 |
| `firstLaunch.completed: true` | 正常启动并恢复上次路由 |
| 预览端口已占用 | 拒绝预览启动 |

## 验证

- `apps/desktop/tests/first-launch-settings.test.mjs` 覆盖状态初始化、旧配置兼容、并发写队列、标记失败不抛出和预览强制路由。
- `apps/desktop/tests/first-launch-routing.test.mjs` 断言主进程判定顺序、`/settings` 初始路由、无首启 HTTP/API/UI/翻译残留，以及设置默认媒体库分区。
- `apps/desktop/tests/initial-route.test.mjs` 覆盖 dev HTTP 与 packaged `file://` URL 的 `#/settings` 追加。
- `pnpm check:app-shell` 检查顶层路由契约。开发预览验证设置媒体库实际渲染，`pnpm check:packaged-desktop` 核对新工作区初始路由、完成标记、语言和随包 IPADIC。
