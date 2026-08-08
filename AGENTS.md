# AGENTS.md — okashi

本文件是仓库级入口说明。默认适用于整个 monorepo；若子目录存在更近的 `AGENTS.md`，则由更近文件覆盖对应范围。

## 作用域

- `AGENTS.md`：全仓默认规则
- `apps/desktop/AGENTS.md`：桌面端局部规则
- `packages/AGENTS.md`：核心包局部规则

## 核心边界

- `packages/*` 必须保持可在 Node 下独立运行、可 CLI 调用、可单元测试，不得依赖 Electron 或 UI。
- Electron 仅作为桌面壳：Main / Renderer / IPC 边界必须清晰。
- NLP 引擎为 Lindera（lindera-nodejs 原生绑定，ADR-0008），集成在 `packages/jp-nlp`：日语（IPADIC）/韩语（ko-dic）/中文（CC-CEDICT）形态素分析 + 内置英语 tokenizer。分词、语种路由、注音、罗马音、输入标准化统一通过该包暴露。词典为外部资产，新环境先 `pnpm fetch:dicts`。
- 优先修根因，不做表面 patch。
- 修改 API、IPC、数据结构时，必须同步更新调用方与类型声明。
- 修改索引、分词、召回或数据库 schema 后，必须提醒执行一次 `pnpm dev:cli -- rebuild`。

## 仓库结构

- `apps/desktop`：Electron + Vue 桌面壳
- `packages/core`：领域模型与共享类型
- `packages/jp-nlp`：多语言 NLP（Lindera 日/韩/中分词、英语 tokenizer、语种路由、用户词典、词形扩展、注音、罗马音、输入标准化）
- `packages/lyric-parser`：LRC 解析
- `packages/indexer`：扫描、建库、增量索引
- `packages/search`：SQLite 查询与结果组织
- `packages/cli`：CLI 入口
- `data`：默认数据库与媒体目录
- `scripts`：辅助脚本

## 常用命令

```bash
pnpm install
pnpm fetch:dicts
pnpm typecheck
pnpm test
pnpm dev:cli -- rebuild
pnpm dev:cli -- index
pnpm dev:cli -- search 食べる
pnpm dev:desktop
pnpm dev:desktop:browser
pnpm --filter @okashi/desktop build
```

## 验证要求

- 改 `packages/*`：运行 `pnpm typecheck`、`pnpm test`，并至少做一次 `pnpm dev:cli -- search <关键词>` 冒烟验证。
- 改 `apps/desktop/*`：运行 `pnpm --filter @okashi/desktop build`，并验证启动、搜索、点击播放、歌词联动。
- 改搜索精度：至少回归 `可愛い / かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す / だます`。
- 改跨语言/汉字搜索：至少回归 `梦 → 夢`、`铁 / 鐵 → 鉄`（跨输入法互搜）、`愛 / 風`（纯汉字不被简体化），见 ADR-0009。
- 改歌曲级/索引路由：至少回归日语歌纯汉字行走 ja（`金輪際` 整词 token + キンリンザイ 注音，不出拼音）、纯拉丁行仍走 en、非日语歌行为不变，见 ADR-0010。
- 改歌词/播放器交互：验证右键菜单、时间偏移累加、切歌归零、翻译/罗马音互斥、罗马音空格分段。
- 改 NLP/索引/分词相关：需提醒用户执行一次 `pnpm dev:cli rebuild`，并验证注音和罗马音在重建后正常显示。

## 文档索引

- 快速开始与环境变量： [README.md](README.md)
- 版本变更日志： [change-log/*](change-log/*)
- 桌面端架构与 API 摘要： [apps/desktop/README.md](apps/desktop/README.md)
- 已实现功能的历史存档文件： [doc/archive/*](doc/archive/*)
- 日语动词变形参考： [doc/日语动词变形规律一览表.md](doc/日语动词变形规律一览表.md)

## 文档维护

- 行为变化优先更新到 [../change-log/*](../change-log/*) 中，每次新建一个小版本的日志文件，而不是继续向 `AGENTS.md` 堆叠实现细节。
- 版本号约定：大范围依赖变更 / 功能重构 → 提升次版本（如 `0.8.0`、`0.9.0`）；小问题修复 → 只提升修订号（如 `0.9.0` → `0.9.1`）。
- 仅把“所有 agent 都必须知道的规则”保留在 AGENTS；背景说明、阶段总结、详细契约放到现有文档并在此链接。
