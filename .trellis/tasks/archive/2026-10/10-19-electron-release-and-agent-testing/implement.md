# Electron 打包发布与 Agent 测试执行计划

## 0. 前置约束

- 本次只验证当前项目原样的 Windows 打包与独立运行。
- 不做首启向导、多语言、释义词典在线下载。
- 任何代码改动前读取根 `AGENTS.md`、`apps/desktop/AGENTS.md`、ADR-0038/0039。
- 不改浏览器开发模式的产品边界。

## 1. 原样打包基线

- [x] 记录当前 `apps/desktop/package.json`、root `package.json`、`package-win.mjs` 状态。
- [x] 清理/备份旧的 `apps/desktop/release` 与 `.deploy-app`，避免把旧 `0.1.0` 产物当结果。
- [x] 原样执行 `pnpm package:desktop`，记录第一个失败点。
- [x] 保存完整日志与产物目录树。

## 2. 产物检查

- [x] 检查 asar 内是否有 `out/main/main.js`、`indexWorker.js`、`dictionaryImportWorker.js`、`preload.cjs`、renderer 入口。
- [x] 检查 `node_modules` 中 `better-sqlite3`、`lindera`、workspace 包是否完整。
- [x] 检查 `resources/data` 的实际内容与体积。
- [x] 检查 `package.json.main` 与实际入口一致。

## 3. 独立运行验证

- [x] 创建隔离测试工作区与最小曲库夹具。
- [x] 启动 `release/win-unpacked/okashi.exe`，确认不依赖仓库 cwd。
- [x] 轮询 `/api/info`，确认 `mode=packaged`。
- [x] 打开主窗口与八个顶层页面，记录控制台错误。
- [x] 通过设置页配置测试曲库，执行重建。
- [x] 重建完成后执行一次搜索与播放。
- [x] 关闭应用，确认端口、worker、子进程无残留。

## 4. 仅修复打包阻碍

- [x] 只修复阻断启动/资源加载/路径解析/worker 执行的问题。
- [x] 不顺手补首启向导、不顺手改未实现功能。
- [x] 修复后重新打包并重复第 2–3 节。
- [x] 记录仍未解决的发布风险，但不将其伪装成已通过。

## 5. 安装包验证

- [x] 静默安装到临时目录。
- [x] 启动安装后的 exe，重复 `/api/info` 与页面加载验证。
- [x] 记录卸载行为。

## 6. 验证命令

```bash
pnpm check:architecture
pnpm typecheck
pnpm test
pnpm check:renderer
pnpm --filter @okashi/desktop build
pnpm package:desktop
```

打包态验证：

```text
临时数据根 + 临时 userData -> 启动 win-unpacked/okashi.exe
-> /api/info mode=packaged
-> 八页导航 + 控制台 error 记录
-> 设置测试曲库并重建
-> 最小搜索 + 播放
-> 优雅退出
```

## 7. 风险与回滚点

- 应用根改造若影响 dev 路径解析，立即回滚到 `OKASHI_APP_ROOT` 显式覆盖并保留旧开发行为。
- 打包脚本改动前保留原始脚本可回滚。
- 不在未完成打包态冒烟前删除现有打包脚本。
