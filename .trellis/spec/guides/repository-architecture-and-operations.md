# Repository Architecture and Operations Guide

> 本文件只保留**没有别处归处**的项目知识与运维不变量。
> 边界、验证矩阵、目录与文档纪律曾有副本驻留于此，且已滞后（目录结构 / 重建口径 / 端口机制均已过时），
> 一律按权威出处读：
>
> - 全仓硬约束 / 改动入口 / 常用命令 / 验证要求 → 根 `AGENTS.md`
> - 桌面实现级回归清单（窗口 / 播放 / TTS / 词典 / 视频 / 面板 …） → `apps/desktop/AGENTS.md`「验证重点」
> - 包级底线（core / search / indexer / jp-nlp 的契约与回归） → `packages/AGENTS.md`
> - 索引库 schema 命名规范 → `doc/adr/0030-index-schema-naming-conventions.md`；架构收敛四条边界 → `doc/adr/0038-architecture-convergence.md`
> - 前端实现规范 → `.trellis/spec/frontend/*`；历史与事故背景 → `change-log/*`

## 1. 运维不变量

### CDP 调试端口与 dev 实例重启

- dev 态（未打包）启用 CDP 调试端口，默认 `9222`；`OKASHI_DEBUG_PORT` 覆盖端口、`OKASHI_DEBUG_ADDRESS` 覆盖监听地址（`apps/desktop/src/main/index.ts`，`app.isPackaged` 守卫）。
- 默认端口清单：Vite `5173`、backend `3001`、CDP `9222` —— 不经说明不得改默认值。
- **幽灵端口**：强杀 Electron 会泄漏 DevTools 监听句柄 —— 进程死后端口仍是 `LISTENING`，新实例绑不上（日志 `Cannot start http server for devtools`），所有 CDP 驱动检查失效；该句柄**只能靠重启机器释放**。
- **重启 dev 实例一律优雅关闭**：`(Get-Process electron).CloseMainWindow()`，等其自行退出；`taskkill` 仅作兜底 —— 强杀就是在制造幽灵。
- 9222 已被幽灵占据时的**绕行**：用 `OKASHI_DEBUG_PORT=<port>`（如 9223）启动新实例，CDP 检查换端点 —— `pnpm check:app-shell -- --cdp http://127.0.0.1:9223`，不必等重启机器。

### 索引 schema「旧名兜底」探针（到期待办）

- `resolveIndexColumn`（`packages/core/src/schema-migration.ts`）的「新名优先 → 旧名兜底」只读分支，是 ADR-0030 §3 改名迁移的**有期限过渡态**（0.37.0 明示「另行收网」，未随该批清理）。
- 到期条件（0.30.0 记录）：任意一次索引运行完成 schema 自愈收敛后，旧列名不复存在 ⇒ 兜底分支成为死代码。
- 现状：0.37.0 已完成多轮索引与重建，**条件已满足**；清理（删 legacy 兜底分支 + 收敛调用点）属独立的小代码任务，未清理前保留本记录。

### 其他

- `assets/`：静态映射资源（如汉字变体 map），非运行时产物。

## 2. 里程碑知识（changelog 摘要，形成于 0.9.x）

> 摘要只覆盖早期演进；0.10 之后的里程碑直接读 `change-log/*`（文件名即一句话摘要）。

- `0.1.x`：Node-first 包架构与 CLI 索引/搜索基线建立。
- `0.2.x – 0.3.x`：桌面壳与模块化 renderer/composables 架构成熟。
- `0.4.x – 0.8.x`：NLP 引擎演进（kuromoji → sudachi → Lindera）与性能架构升级。
- `0.7.x – 0.9.x`：两阶段索引/富集、多语言与汉字变体搜索改进、排序与路由加固。
- `0.9.3`：工程质量加固（质量网、构建链可靠性、安全性收紧）。