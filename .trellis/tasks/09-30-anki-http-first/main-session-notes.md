# 主会话补充核验（不与子 agent 的 baseline.md 重叠，故单列）

## design.md §3 的核验点：ffmpeg 长请求会不会被 http server 掐断

**结论：不会，Q22（单次 await）可安全落地。**

`apps/desktop/src/main/server/apiServer.ts` 全文只有三处与 server 生命周期相关：
`import { createServer } from 'node:http'`（`:2`）、`createServer(async (req,res) => …)`（`:85`）、
`server.listen(PORT, '127.0.0.1', …)`（`:381`）。**没有任何一处设置 `requestTimeout` /
`headersTimeout` / `server.timeout` / `keepAliveTimeout`。**

因此走 Node 默认值：
- `server.requestTimeout` = 300_000ms（5 分钟）—— 接收完整请求体的上限
- `server.headersTimeout` = 60_000ms
- `server.timeout`（socket 空闲）= **0**（Node 13 起不再默认超时）

`ankiService.ts:270-303` 的 ffmpeg 切片是**秒级**，远在安全区内。故 `POST /api/anki/cards`
保持单次 await（模态框转圈）即可，不需要改成 TTS 模型安装那种「POST 起任务 + GET 轮询」
—— 那个先例存在是因为模型下载是**分钟级**。

⚠️ 行号提示：审计时记录的是 `createServer:74` / `listen:367`，现在是 `:85` / `:381`，
偏移来自本子任务自己新增的 Anki 路由接线。**所有任务产物里的 `apiServer.ts` 行号都需重新 grep。**

## 对子任务 3 的连带影响

`apiServer.ts` 的 `shutdown()`（审计记录为 `:373-386`）行号同样已偏移。子任务 3 在
`SIGINT` / `SIGTERM` 处理里追加 best-effort `shutdownTts()` 时，**必须重新 grep 定位**，
不要按 prd/design 里的旧行号硬改。
