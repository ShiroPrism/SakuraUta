# AGENTS.md — apps/desktop

本文件仅覆盖 `apps/desktop/**`。未特别说明的全局规则，仍遵循仓库根 [AGENTS.md](../../AGENTS.md)。

## 目标与边界

- 此目录是 Electron + Vue 桌面壳，不承载可复用核心业务逻辑。
- Renderer 不得直接访问 Node 能力；必须经 `preload.ts` 或 IPC 暴露。
- 搜索、索引、歌词解析等核心逻辑应继续放在 `packages/*` 或桌面端服务层，不写进 UI 组件。
- NLP 能力（分词、注音、罗马音）通过 `@okashi/jp-nlp` 提供，桌面端不直接依赖 kuromoji、kuroshiro 等 NLP 库。
- `wanakana` 仅在 renderer（Vue 前端）的 IME 输入场景直接引用；main-dev.ts 的假名/罗马字转换统一走 `@okashi/jp-nlp`。
- 不随意修改默认开发端口：Vite `5173`，backend `3001`。

## 与 Trellis Spec 的分工

- AGENTS 负责桌面端必须立即遵守的边界、命令、回归项。
- 组件/composable/状态/类型等实现规范优先看 Trellis 前端文档：
	- [.trellis/spec/frontend/index.md](../../.trellis/spec/frontend/index.md)
	- [.trellis/spec/frontend/component-guidelines.md](../../.trellis/spec/frontend/component-guidelines.md)
	- [.trellis/spec/frontend/quality-guidelines.md](../../.trellis/spec/frontend/quality-guidelines.md)

## 关键文件

- `electron.vite.config.ts`：main/preload/renderer 三段构建编排（产物输出到 `out/`）
- `src/main.ts`：Electron Main 与窗口/IPC
- `src/main-dev.ts`：本地 backend HTTP API
- `src/preload.ts`：`window.okashi` 桥接（构建为 `out/preload/preload.cjs`，沙箱要求 CJS）
- `src/renderer/App.vue`：主界面与播放器联动
- `src/renderer/env.d.ts`：Renderer 侧 API 类型

## 本地约定

- 保持 `window.okashi`、HTTP API、Renderer 类型声明同步演进。
- 若新增或修改桌面端接口，至少同步更新：`src/main-dev.ts`、`src/main.ts` 或 `src/preload.ts`、`src/renderer/env.d.ts`。
- 样式优先使用现有 Tailwind 体系；不要重新引入新的全局样式文件。
- UI 组件优先使用现有 `shadcn-vue` 组件；仅在没有合适组件或确有定制需求时自行实现。
- SQLite 访问保持使用 `better-sqlite3`，不要回退到 `node:sqlite`。
- 不使用 emoji 图标，始终使用 Lucide 图标库。

## 常用命令

```bash
pnpm dev:desktop
pnpm dev:desktop:browser
pnpm dev:desktop:browser:clean
pnpm --filter @okashi/desktop build
```

## 验证重点

- 通用改动：`pnpm --filter @okashi/desktop build`，并验证启动、搜索、点击命中后播放、歌词联动。
- 改搜索 UI 或结果结构：额外回归 `可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`。
- 改跨语言/汉字搜索：额外回归 `梦 → 夢`、`铁 / 鐵 → 鉄`、`愛 / 風`，并确认日语汉字查询的 token 展示为日语词性/读音（ADR-0009）。
- 改歌词/播放器交互：验证右键菜单不误关闭、字号调整不引起抖动、时间偏移可连续 `±0.5s` 累加且切歌归零、翻译/罗马音互斥、罗马音按空格分段显示。
- 改索引/分词/召回/schema 相关流程时：提醒执行 `pnpm dev:cli -- rebuild`。

## 文档索引

- 桌面端架构与启动方式： [README.md](README.md)
- 全局协作规则： [../../AGENTS.md](../../AGENTS.md)
- 版本变更日志： [../change-log/*](../change-log/*)
- Trellis 仓库规范： [../../.trellis/spec/guides/repository-architecture-and-operations.md](../../.trellis/spec/guides/repository-architecture-and-operations.md)

## 文档维护

- 本文件不再重复记录阶段日志、完整实现清单或详细搜索策略说明；这些内容应更新到 [../change-log/*](../change-log/*) 等主题文档。
- 本文件只保留桌面端 agent 必须立即知道的边界、命令和验证要求。
