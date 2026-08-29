# 执行计划 — 在线音乐平台 Provider 集成

对应任务：`08-09-online-music-providers`。设计见 [design.md](./design.md)，需求/验收见 [prd.md](./prd.md)。

分阶段推进，每阶段有独立验证命令与回滚点。**先离线可测的骨架，再接真实平台，最后接线 backend/CLI**——避免一上来就依赖外网导致无法增量验证。

## 阶段 0：包骨架与契约（离线可测）

1. 新建 `packages/online-music`：package.json（ESM-only、`workspace:*` 依赖 `@okashi/core`）、tsconfig、tsconfig.build.json、test 目录，照抄 `@okashi/search` 的结构。
2. 写 `types.ts` 统一契约（design.md §2）+ `ProviderError`。
3. 写 `cookie-jar.ts`、`cache.ts`（LRU + TrackUrlCache）、`http/`（fetch 包装 + 限流信号量）。
4. 写 `registry.ts` 与 `service.ts` 骨架（换源编排先留 provider 注入口）。
- **验证**：`pnpm install`；`pnpm --filter @okashi/online-music build`；`pnpm typecheck`。
- **回滚点**：git commit「包骨架」。

## 阶段 1：离线单测（不依赖外网）

5. 为 cookie jar、LRU/TTL、置灰判定、换源编排（mock provider）、相似度匹配写单测。
6. 为 netease weapi/eapi、kuwo Secret 哈希写 golden test（已知明文/密文对）。
- **验证**：`pnpm --filter @okashi/online-music test` 全绿。
- **回滚点**：commit「离线单测」。

## 阶段 2：netease provider（最复杂，先啃硬骨头）

7. 移植 netease：weapi/eapi 加密、搜索、歌单广场/详情、播放 URL（999k）、歌词（含翻译）、置灰。
8. 真实网络冒烟：search「可愛いい」→ 取 URL → 取歌词。
- **验证**：单测 + 手动冒烟记录。
- **回滚点**：commit「netease provider」。

## 阶段 3：其余三平台

9. kuwo（token + Secret）→ 10. migu（无签名）→ 11. qq（musicu.fcg + 128k）。每个平台：移植 → 单测 → 冒烟。
- **验证**：四平台各跑 search→trackUrl→lyric 冒烟，记录命中率与置灰行为。
- **回滚点**：每平台一个 commit。

## 阶段 4：歌词富化 + 换源落地

12. `lyrics.ts`：接 `@okashi/lyric-parser` + `@okashi/jp-nlp` 实时富化（先确认 jp-nlp 在包内实例化方式，见 design.md §13）。
13. 打通 `service.resolveTrackUrl` 换源真实链路，验证撞库取到备用 URL。
- **验证**：在线歌词返回带注音/罗马音结构（罗马音按空格分段）；换源回归用例通过。
- **回滚点**：commit「歌词富化 + 换源」。

## 阶段 5：backend + CLI 接线

14. `apps/desktop/src/services/handlers/onlineHandlers.ts`：五个 `/api/online/*` 路由，注入进程级 service 单例；注册进 main-dev.ts handler 链。
15. 更新 `src/renderer/env.d.ts` 在线 API 类型。
16. `@okashi/cli` 新增 `online search/url/lyric/playlist` 子命令。
- **验证**：`pnpm --filter @okashi/desktop build`；`pnpm dev:cli -- online search 食べる`；curl 打 `/api/online/search`。
- **回滚点**：commit「backend + CLI 接线」。

## 阶段 6：回归 + 收尾

17. 本地搜索回归：`可愛い/かわいい`、`痛い`、`押し寄せる`、`仕込む`、`騙す/だます`、`金輪際`，确认 `/api/search` 零变化。
18. 全仓 `pnpm typecheck` + `pnpm test`。
19. 更新 change-log（新文件 `change-log/<下一版本>.md`）；按需补 glossary/AGENTS 链接；提醒用户本期未动索引无需 rebuild。
- **验证**：全套门禁通过。

## 每阶段通用验收（对齐 AGENTS 验证要求）

- 改 `packages/*`：`pnpm typecheck` + `pnpm test` + CLI 冒烟。
- 改 `apps/desktop/*`：`pnpm --filter @okashi/desktop build` + 启动验证。
- 本期不动索引/分词/召回/schema，故无需 `rebuild`（收尾时向用户确认说明）。

## 风险与应对

- 上游端点腐烂：单测用 mock 保证逻辑正确，真实冒烟失败时先判定是代码还是上游变更（对照工作区 `listen1_providers/` 与上游最新源码）。
- 限流触发风控：换源撞库与歌单 N+1 必须走并发信号量；冒烟间隔不宜过密。
- jp-nlp 实例化方式未定（design.md §13）：阶段 4 前先用最小 spike 确认，再动工。
