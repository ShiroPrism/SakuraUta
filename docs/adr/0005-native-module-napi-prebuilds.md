# ADR-0005: 原生模块去重编译化 —— better-sqlite3 13.x 与 N-API prebuilds

- **Status:** Accepted
- **Date:** 2026-08-04
- **Supersedes:** `electron-rebuild` / `rebuild:electron` / `rebuild:node` 双 ABI 重编译机制（0.3.2 引入）

## Context

`pnpm dev:desktop` 无法启动，报 `EPERM: operation not permitted, unlink better_sqlite3.node`。逐层排查出三层根因：

1. **直接原因（Windows 文件锁）**：一个 20:00 启动后未退出的孤儿 backend 进程（`node dist/main-dev.js`，端口已释放、进程仍存活，由 fs.watch 句柄维持）把 `better_sqlite3.node` 作为模块加载。Windows 下被加载的 DLL/.node 允许改名但禁止删除，`electron-rebuild` 的 unlink 因此 EPERM。旧流程的 `kill-port.mjs` 只按端口清理，永远找不到这类不监听端口的孤儿进程。

2. **流程原因（无谓重编译）**：旧流程每次 `dev:desktop` 都执行 `electron-rebuild -f`（强制全量），先 unlink 旧 `.node` 再重编译——既慢（~1 分钟）又正好暴露在文件锁风险窗口里。桌面模式（Electron ABI）与浏览器模式（Node ABI）共用 `.pnpm` store 里的同一份 `.node`，模式切换反复触发重编译。

3. **深层原因（V8 API 不兼容）**：即使锁解开，better-sqlite3 12.8.0 也无法为 Electron 42 编译——Electron 42.8.0（Node v24.18.0，ABI 146）的 V8 比同号 Node（ABI 137）更新，`v8::External::Value()` / `v8::External::New()` 等 API 签名已变更，12.8.0 源码编译直接失败。这意味着桌面端在 Electron 42 上**从未有过可用的原生二进制**。

候选方案：

1. **升级 better-sqlite3 到 13.x** — 13.0.0 起改用 `node-addon-api`（N-API），`gypfile: false`，随包内置全平台 `prebuilds/`。N-API 二进制 ABI 稳定，Node（ABI 137）与 Electron（ABI 146）通用，无需任何重编译。
2. 保留 12.x + 修补重编译流程（戳记门控、进程清理）— 治标：仍需每次环境变化重编译，且 12.8.0 源码根本编译不过 Electron 42。
3. 降级 Electron 到 12.x 支持的版本 — 放弃新 Electron 的修复与特性，本末倒置。

## Decision

采用 **better-sqlite3 `^13.0.2`**，并**彻底移除 ABI 重编译机制**：

- 四处版本声明（root、`apps/desktop`、`packages/search`、`packages/indexer`）统一升到 `^13.0.2`。
- 删除 `rebuild:electron` / `rebuild:node` 脚本与 `@electron/rebuild` 依赖；`dev` 脚本不再包含任何 rebuild 步骤。
- `dev:desktop:browser` 不再需要先切 Node ABI。
- `pnpm-workspace.yaml` 的 `ignoredBuiltDependencies` 改为 `onlyBuiltDependencies: [better-sqlite3, electron, esbuild]`——此前配置导致 install 脚本被跳过，是历史上"装完没有二进制"混乱的源头之一。
- 加载路径：`lib/binding.js` 直接 require `prebuilds/win32-x64.node`（N-API）。

## Consequences

**优点：**
- `pnpm dev:desktop` 启动链路不再触碰任何 `.node` 文件，EPERM 一类问题从机制上消失。
- 桌面/浏览器/CLI 三种运行时共用同一份二进制，双 ABI 横跳问题不复存在。
- 冷启动 dev 省去 ~1 分钟强制重编译。
- `pnpm install` 后原生模块即装即用（构建脚本白名单已修正）。

**代价：**
- 若未来引入其他非 N-API 原生模块，需要重新评估 ABI 策略（届时可参考本 ADR 排查记录中的"按模块加载扫描持有进程"手段）。
- better-sqlite3 12→13 为大版本升级；已验证 `new Database` / `prepare` / `pragma` 等现有用法、全包 typecheck 与搜索回归无异常。

**排查手段存档（Windows 文件锁类问题）：**
- 被加载的 `.node` 可 `rename` 但不可 `unlink`（EPERM）——据此区分"属性/权限问题"与"进程占用"。
- 用 PowerShell 枚举 `Get-Process | % { $_.Modules }` 中 FileName 落在仓库 `node_modules` 内的进程，可精确定位持有者（按端口/镜像名清理会漏掉不监听端口的孤儿进程）。
