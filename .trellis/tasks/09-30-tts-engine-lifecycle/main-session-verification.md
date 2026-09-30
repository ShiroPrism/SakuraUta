# 主会话实机验证结论（子任务 3 步骤 4；子 agent 未做，由主会话执行）

验证时间：2026-09-30 · 环境：`pnpm dev:desktop` dev 实例（vite 从源码服务，含全部改动）· 引擎：`D:\VOICEVOX\vv-engine\run.exe`（VOICEVOX **0.25.2**）
判据：任务管理器的 `run.exe` PID（不看 UI）；退出方式一律为**应用内退出**（CDP 发 `window.close()` → `window-all-closed` → `app.quit()` → `before-quit` 闸门），**未使用 taskkill 杀 Electron**。

| 项 | 方法 | 结果 |
| --- | --- | --- |
| **4.5 并发闸** | 引擎离线时**同时**发两个 `POST /api/tts/engine/start` | ✅ 两个响应都 `state:online` / `spawnedByUs:true` / `version 0.25.2`，而 `run.exe` **只有 1 个**（PID 25476）。修复前这里会双 spawn 并丢掉第一个 child 句柄 |
| **4.2 切 enginePath 回收** | 记 PID-A=25476 → `POST /api/settings/tts {"enginePath":""}` → `GET /api/tts/status` 触发 `getRuntime()` 惰性重建 | ✅ **PID 25476 已消失**，`run.exe` 零残留。新装配 `state:not_installed`（自动探测未命中，本机引擎在 D: 而非注册表/LOCALAPPDATA，属预期） |
| **4.4 损坏路径** | `enginePath` = `D:/VOICEVOX/vv-engine/run-does-not-exist.exe` → `POST /api/tts/engine/start` | ✅ **0s** 返回 `HTTP 503` + `{"error":"未找到 VOICEVOX 引擎安装（手填路径无效、注册表与默认路径均无命中）…","code":"engine_offline"}`；`GET /api/info` 仍 **200**（main 未崩）；无孤儿 `run.exe` |
| **4.1 正常退出回收** | 恢复真实 `enginePath` → 代启动（PID-A=**6180**，`spawnedByUs:true`）→ CDP 关窗 | ✅ 应用已退出（3001 无响应、dev 任务 exit 0，说明 2s 闸门未把退出卡住）；**PID 6180 已消失**；`run.exe` 零残留 |
| **4.3 绝不误杀（最高优先级）** | 脚本以 `spawn(EXE, [], {detached:true, stdio:'ignore'})` + `unref()` **模拟用户自启**（PID-U=**28168**，`/version` 在线）→ 启动应用 → 查归属 → 用一次 TTS → CDP 关窗 | ✅ `GET /api/tts/status` = `state:online` / **`spawnedByUs:false`**（在线短路不记身份）；`POST /api/tts/speak` → **200 `audio/wav` 71,724 字节**（合成链路正常）；应用退出后 **PID-U 仍存活**、`/version` 仍可访问。随后只清理这个自己启动的对照进程，`run.exe` 零残留 |

## 4.4 顺带暴露并修掉的一个既有缺陷（计划外，commit `1101ad4`）

4.4 第一次执行时**不是**返回错误，而是 **curl 挂到 60s 超时**，且 dev 日志出现主进程
`UnhandledPromiseRejection: ERR_HTTP_HEADERS_SENT`（rejection id 75），栈指向
`sendTtsError ← handleTtsEngineStartRequest`。

根因是既有的 handler 反模式（**非本次引入**）：`res.writeHead(200)` 写在 `await` **之前**，
所以 `startEngine()` 一抛错，① 客户端只收到 header、永远等不到 body（设置页表现为模态框无限转圈）
② catch 里的 `sendTtsError` 再 `writeHead(500)` → `ERR_HTTP_HEADERS_SENT` 从 catch 内抛出、
逃出 async handler → 主进程 unhandled rejection。全仓 handler 此前**零** `headersSent` 守卫，
同一反模式共 **6 处**：`ttsHandlers` 的 status / voices / engine-start / models，
`dictionaryHandlers` 的 list / import。

修法：6 处把 `await` 提到 `writeHead` 之前（成功路径行为完全不变）+ `sendTtsError` 加
`headersSent` 兜底守卫。**属计划外改动**，按 Q5 的例外条款处理（它**阻塞**本子任务验收 4.4
的「UI 给出错误而非卡死」），已在 commit message 里写明理由与前后对照。

## 未能实机验证 / 覆盖边界（如实记录）

- **dev 终端 Ctrl+C 路径**：未测。design.md §2 已论证它走 SIGINT 而非 `before-quit`，
  只 best-effort、不保证回收，是**已记录的残留缺口**而非缺陷。验收以应用内退出为准。
- **spawn 超时（30s 内未上线）路径**：未实机构造（需要让引擎进程起来但 `/version` 不应答，
  本机无此条件）。由 `packages/tts/tests/engine-manager.test.ts` 的新增用例覆盖
  （断言超时后 `kill` 被调用且 `wasSpawnedByUs()===false`）。
- **引擎自崩路径**：同上，由新增用例覆盖（`exit` 后 `wasSpawnedByUs()===false`、
  `stopEngine()` 返回 false 且不再 kill）。
- **迟到 exit 不误清新身份**：由新增用例覆盖（A.exit → 重 spawn B → 再 A.exit → 身份仍是 B）。
- **VVM 安装失败 / 回滚**：未实机跑（需要下载 60–130MB 或人为破坏模型目录）。
  `packages/tts` 既有的 `vvm-model-manager` 用例（quarantine / rolled_back / engine_broken /
  restart_required 四态）全绿，且本次**未改动** `VvmModelManager`。

## 环境清理确认

验证结束后：`run.exe` 零残留、`electron.exe` 计数 **0**、3001 与 9222 均已释放、
两个一次性探针脚本（`scripts/probe-tts-quit-reclaim.mjs`、`scripts/probe-tts-no-kill.mjs`）
与 `/tmp/user-engine-pid` 已删除、`data/settings.json` 的 `tts` 已恢复为
`{"enginePath":"D:\\VOICEVOX\\vv-engine\\run.exe","voiceId":"3","speed":0.7}`（逐字与验证前一致）。

⚠️ 过程中一次 shell 转义失误曾把 `enginePath` 写成含垂直制表符的坏值（`node -e` 在 Git Bash
双引号里 `\\\\` 被折叠），已用「`String.fromCharCode(92)` + 数组 join」的零转义写法修回并核验。
教训：涉及 Windows 反斜杠路径的写入不要用 `node -e` 经 shell 传参，写成临时脚本文件。
