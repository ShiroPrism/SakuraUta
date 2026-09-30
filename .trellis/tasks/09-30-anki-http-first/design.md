# 技术设计 — Anki 收敛到 HTTP-first

## 1. 错误模型映射（本设计最关键的决策）

现状是两套不兼容的错误约定：
- Anki IPC 返回**带内**状态：`{status:'error', message}`（`main/index.ts:165`），HTTP 状态码概念不存在；中文 UI 文案是**契约级**的。
- 其余 HTTP 路由用**状态码 + `{error}`**（`apiServer.ts:333,360`、`handlers/queryHandlers.ts:76-80` 的 500）。

**决定**：`POST /api/anki/cards` 对**所有领域结果**返回 `200 + AnkiSubmitResult`（形状逐字不变），只对**传输/校验层**问题用非 200：

| 情况 | 状态码 | body |
| --- | --- | --- |
| 提交成功 / 去重命中 / append / 建了 note type | 200 | `AnkiSubmitResult`（`status: 'success' \| …`） |
| AnkiConnect 不可达、Anki 返回错误等业务失败 | 200 | `AnkiSubmitResult`（`status: 'error', message`） |
| body 形状非法 / 缺字段 | 400 | `{error}` |
| 未预期异常 | 500 | `{error}` |

理由：Anki 提交的失败**不是 HTTP 层的失败**——「AnkiConnect 没开」「找到重复笔记」是领域结果，renderer 今天要读 `result.status` 分支处理。把它们映射成 4xx/5xx 会迫使 `useAnki` 的调用方全部改写，违反「不改变错误语义」。400/500 只保留给「请求本身不成立」的情况，与其余路由一致。

⚠️ 这条要写进 ADR-0039：它是「HTTP-first 不等于把所有失败都变成 HTTP 错误码」的一个具体判例，未来读者会问为什么 Anki 路由的 200 里能有 `status:'error'`。

## 2. 路由与 handler 形状

新增 `main/handlers/ankiHandlers.ts`，严格照 `queryHandlers.ts:7-58` 的形状：

```
export async function handleAnkiRoutes(req, res, ctx): Promise<boolean>
  // 1. URL 前缀自匹配：不匹配 → return false（让 apiServer 链继续）
  // 2. parseJsonBody（handlers/httpBody.ts:24；413 由 PayloadTooLargeError 处理）
  // 3. 形状校验 → 400 {error}
  // 4. 委派 ctx.ankiService.submitAnkiCard(payload, dbPath)
  // 5. writeHead(200) + JSON
  // catch → 500 {error}
```

`apiServer.ts` 侧接线：在顺序链里加一行 `if (await handleAnkiRoutes(req, res, ctx)) return;`，并把 `ankiService` 与 `getCurrentDbPath` 注入 ctx（照 `apiServer.ts:308` 给 `mediaHandlers:472` 传 dbPath 的既有做法）。

**不新建 usecase**：`ankiService.submitAnkiCard` 已经是服务层编排，handler 只做 transport 即符合 ADR-0038 决策 4。AGENTS.md 明确 usecases 只三处、不得扩成通用分层。

## 3. ffmpeg 长请求的可行性核验

Q22 = a（单次 await）。落地前必须核验 `apiServer` 不会在 ffmpeg 完成前掐断请求：
- Node `http.Server` 的 `requestTimeout` 默认 300s、`headersTimeout` 60s、`server.timeout`（socket 空闲）默认 0。ffmpeg 切片是秒级，落在安全区内。
- 但必须**实际检查** `apiServer.ts:367` 附近的 `createServer` 是否显式设置过任何 timeout；若设置过且小于最坏切片时长，需要在 ADR-0039 里记明或调整。
- 核验方式：实机提交一张带长音频句的卡片，确认不被中断。

## 4. DB 路径的收敛点

删除 `main/index.ts:35,42-50,69`（`resolveDesktopDbPath` / `getAppRoot` / `dbPath`）后，Anki handler 通过 ctx 拿到 dbPath，来源与 `mediaHandlers.ts:472` **完全同源**：`apiServer.ts:308` 的 `getCurrentDbPath()`。

这条链最终落到 `workspaceConfig.getWorkspacePaths():202-215`（root 经 `findWorkspaceRoot`，尊重 `OKASHI_APP_ROOT:12`）→ core `resolveWorkspacePaths:84-115`。收敛后 Anki 自动获得：
- `data/settings.json` 优先级（今天 Anki **完全无视**它）
- `OKASHI_DB_PATH` env override（今天 Anki **完全无视**它）
- 与全应用同一个库文件（今天只有 legacy 文件的机器上会**指向不同的库**）

**不补 legacy fallback**（Q21 = a）。若真有用户机器上只有 `data/okashi.db`：其余所有模块今天已经在无视它、并用 `okashi.sqlite`（不存在则新建），所以删除 fallback 是让 Anki **加入**既有行为，不是引入新行为。

## 5. `useAnki.ts` 的收敛后形状

删除 `:37-210`（约 170 行第二实现）与 `:229`/`:253` 的二选一分支后，`submitCard` 只剩一条路径：

```
submitCard(payload) → apiClient POST /api/anki/cards → AnkiSubmitResult
```

- `window.okashi?.ankiSubmitCard` 的 optional-chain 守卫**一并删除**（不再有 IPC 路径）。
- 浏览器模式（开发辅助环境）因此顺带走同一条 HTTP 路由。按父 PRD §环境定位（Q36）这**不是产品行为改变**，不需要为它保留分支、不需要验证、不记 change-log 例外。
- 错误文案改取 `ApiError.detail ?? ApiError.message`（依赖子任务 1 步骤 1）。
- ⚠️ 保留 `useAnki` 现有的 UI 状态机（模态开关、提交中、结果展示）与 `AnkiModalTarget` 语义，只换 transport。

## 6. 删除清单（每项删前必须全仓 grep 复核零消费者）

| 符号 | 位置 |
| --- | --- |
| `ipcMain.handle('anki-get-song-lyrics')` | `main/index.ts:153-159` |
| `ipcMain.handle('anki-check-connect')` | `main/index.ts:161` |
| `ipcMain.handle('anki-submit-card')` | `main/index.ts:163-175` |
| `ankiGetSongLyrics` / `ankiCheckConnect` / `ankiSubmitCard` | `preload.ts:24-32` |
| 同上三条声明 | `env.d.ts:22-24` |
| `checkAnkiConnect` + 直连 AnkiConnect 的 `callAnkiConnect` | `useAnki.ts:42,252-267` |
| 浏览器模式第二实现 | `useAnki.ts:37-210` |
| `resolveDesktopDbPath` / `getAppRoot` / `dbPath` | `main/index.ts:35,37-40,42-50,69` |
| `AnkiLyricLine`（若确认无其它消费者） | `shared/types/anki.ts` |
| `ankiService.checkAnkiAvailable:47`（若确认无其它消费者） | `main/services/ankiService.ts` |

⚠️ `ankiService.submitAnkiCard` 及其下游（`callAnkiConnect:23-45`、模板 `:88-162`、add/append `:164-268`、ffmpeg `:270-303`）**全部保留**——它们从 IPC handler 的下游变成 HTTP handler 的下游，代码本身不动。

## 7. 门禁

- 启用子任务 1 推迟的 `window.okashi` 白名单断言（R7）：白名单 = `pick-*` / `window-*` / `on*` / `get-app-info`。Anki 三条删除后该断言应天然通过。
- `fluent-ffmpeg` 的子进程盲区（`no-child-process` 正则只匹配 `spawn(` 之类，`tests/check-architecture.mjs:53`）：**只登记豁免 + 在 ADR-0039 注明 ffmpeg 是已批准的 main 侧子进程**，不改规则（Q29 = d）。改规则的风险大于收益。

## 8. 测试策略

Anki 全链路今天零测试。本次**不追求补齐端到端测试**（需要真实 Anki + AnkiConnect，环境相关，违反「测试必须环境无关」），而是：
- 在 `apps/desktop/tests/` 加一个**环境无关**的 handler 形状测试：给定合法/非法 body，断言 400 / 200 的状态码与 body 形状（用 stub 替代 `ankiService`，不触网、不触 Anki）。
- 端到端行为靠 implement.md 的实机验收清单（Electron + 浏览器双跑）。
- 这条取舍要写进 ADR-0039，否则「Anki 无测试」会被下一个人当成疏漏而非决定。

## 9. 回滚

改动跨 main / preload / renderer / shared 四层，但**不涉及 schema、不涉及索引、不涉及 API 既有路由**，所以整体可 `git revert`。回滚顺序必须与提交顺序相反：先 revert renderer（恢复 `useAnki` 第二实现），再 revert preload/env.d.ts，最后 revert main。若只 revert main 而不 revert renderer，会出现 renderer 调 HTTP 而 main 只有 IPC 的**断裂态**。

⚠️ 因此本子任务的提交切分要保证：**每个 commit 自身是可运行状态**，不存在「main 已删 IPC 但 renderer 还在调」的中间 commit。见 `implement.md`。
