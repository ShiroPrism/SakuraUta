# Repository Architecture and Operations Guide

> 本文件只保留**没有别处归处**的项目知识与运维不变量。
> 边界、验证矩阵、目录与文档纪律曾有副本驻留于此，且已滞后（目录结构 / 重建口径 / 端口机制均已过时），
> 一律按权威出处读：
>
> - 全仓硬约束 / 改动入口 / 常用命令 / 验证要求 → 根 `AGENTS.md`
> - 桌面实现级回归清单（窗口 / 播放 / TTS / 词典 / 视频 / 面板 …） → `.agents/skills/project-verify/`（references 按域）
> - 包级底线（core / search / indexer / nlp 的契约与回归） → `packages/AGENTS.md`
> - 索引库 schema 命名规范 → `docs/adr/0030-index-schema-naming-conventions.md`；架构收敛四条边界 → `docs/adr/0038-architecture-convergence.md`
> - 前端实现规范 → `.trellis/spec/frontend/*`；历史与事故背景 → `change-log/*`

## 1. 运维不变量

### CDP 调试端口与 dev 实例重启

- dev 态（未打包）启用 CDP 调试端口，默认 `9222`；`OKASHI_DEBUG_PORT` 覆盖端口、`OKASHI_DEBUG_ADDRESS` 覆盖监听地址（`apps/desktop/src/main/index.ts`，`app.isPackaged` 守卫）。
- 打包态**默认不开放 CDP**；Agent 实机验证用 `OKASHI_TEST_CDP_PORT=<port>` 显式开启（仅测试环境变量，发布构建不设置即关闭）。
- 默认端口清单：Vite `5173`、backend `3001`、CDP `9222` —— 不经说明不得改默认值。
- **幽灵端口**：强杀 Electron 会泄漏 DevTools 监听句柄 —— 进程死后端口仍是 `LISTENING`，新实例绑不上（日志 `Cannot start http server for devtools`），所有 CDP 驱动检查失效；该句柄**只能靠重启机器释放**。
- **重启 dev 实例一律优雅关闭**：`(Get-Process electron).CloseMainWindow()`，等其自行退出；`taskkill` 仅作兜底 —— 强杀就是在制造幽灵。
- 9222 已被幽灵占据时的**绕行**：用 `OKASHI_DEBUG_PORT=<port>`（如 9223）启动新实例，CDP 检查换端点 —— `pnpm check:app-shell -- --cdp http://127.0.0.1:9223`，不必等重启机器。

### 打包态独立运行（packaged runtime）

- **产品身份**：用户可见名 = `SakuraUta`；打包 `appId` = `com.sakurauta.desktop`，`productName` = `SakuraUta`，Windows 安装包 = `SakuraUta-<version>-setup-<arch>.exe`，unpacked exe = `SakuraUta.exe`。`okashi` 仅保留为内部技术名（`@okashi/*`、`window.okashi`、`OKASHI_*`、SQLite/锁/缓存文件名）。见 ADR-0047。
- **userData**：安装态固定 `%APPDATA%\SakuraUta`，开发态固定 `%APPDATA%\SakuraUta-dev`；两者单实例锁与业务工作区彼此独立。产品版本只由 root 与 `apps/desktop/package.json` 维护，内部 `private` 包不带 `version`。
- **应用根**：打包态 `findWorkspaceRoot()` 固定返回 `<userData>/workspace`（即 `%APPDATA%\SakuraUta\workspace`），不依赖 cwd 上溯 `pnpm-workspace.yaml`；`OKASHI_APP_ROOT` 仍可显式覆盖（测试/运维）。开发态业务根仍是找到的仓库根（`F:\SakuraUta\data`）。`@okashi/nlp` 的词典与静态资源解析必须接受 `OKASHI_APP_ROOT` / `OKASHI_ASSETS_DIR`，不能各自猜 cwd。
- **只读资源 vs 可写工作区**。安装包 `resources/` 放程序、`assets/`、`data/user-dict/ja.csv` 种子和 `licenses/opencc-js/` 授权文件。OpenCC 转换表随 renderer 打包，分词词典仍从设置页下载到 userData 工作区。`data/settings.json`、`okashi.sqlite`、`dictionaries.sqlite`、缓存和网易云会话不得进包。
- **词典按需下载 + 用户词典种子**：七套分词词典（日语四套 + CC-CEDICT / Jieba + ko-dic）由设置页下载到 `<userData>/workspace/data/dicts`；安装包不再复制默认词典，也没有内置词典的 pin 复制。`data/user-dict/ja.csv` 种子仍只在目标不存在时复制。
- **端口冲突**：`startInProcessApiServer()` 的 `listen` 必须处理 `error`；EADDRINUSE 记录错误后返回，**窗口仍要创建**。不能让 Promise 永久 pending —— 那会形成“有进程、无窗口”的僵尸应用。
- **测试隔离**：打包态冒烟用 `OKASHI_TEST_USER_DATA_DIR=<temp>` 隔离单实例锁与用户数据；测试目录存在且未显式设置 `OKASHI_APP_ROOT` 时，工作区派生为 `<temp>/workspace`（dev 与打包态同口径），显式 `OKASHI_APP_ROOT` 仍优先；测试先断言 3001 空闲，再断言 API 端口确实归本次启动的 PID，结束后终止进程树并确认端口释放。不得用固定端口探测冒充“本次产物启动成功”。
- **产物保留**：打包脚本把上一版 `release/` 移到 `release.prev/` 后再构建，失败不会销毁上一版可回滚安装包；若旧 `release.prev/` 被系统句柄占用，可整体轮换到 `release.prev-<timestamp>/` 再尝试清理；若目录本身无法重命名，则把当前 `release/` 归档到时间戳目录并继续构建。清理失败时保留归档路径供人工处理。`release.prev/` 与 `release.prev-*` 均不提交。
- **验证入口**：`pnpm check:packaged-desktop`（资源白名单 + 无个人数据 + 独立启动 + 端口归属）；页面级实机检查用 `pnpm check:app-shell -- --cdp <endpoint>`，打包态页面 URL 是 `file://…/app.asar/out/renderer/index.html`，不是 5173。

### 网易云 eapi 会话身份

- `NeteaseSessionClient` 的 `deviceId` 是**实例级不变量**：二维码创建、轮询、账号查询、续期、登出与个人数据请求必须复用同一值，不能按请求重新生成。`requestId` 才是请求级字段。
- eapi body 的 `header` 与 HTTP `Cookie` 必须来自**同一字段表**（`deviceId` / `os` / `osver` / `appver` / `channel`）；只改其中一侧会产生服务端可见的设备身份分叉。

### Trellis 脚本目录本地化

- `.trellis/scripts/` 由 Trellis 安装/升级管理，**不纳入 Git**；仓库级忽略规则使用锚定路径 `/.trellis/scripts/`。根 `scripts/` 是项目开发工具，必须继续跟踪，不能用未锚定的 `scripts/` 规则。
- 从全局安装恢复时，脚本模板位于 `@mindfoldhq/trellis/dist/templates/trellis/scripts`；恢复后先运行 `python ./.trellis/scripts/task.py current --source`。若 `.trellis/.version` 与安装模板版本不一致，不要直接跑完整 `trellis update`，先评估版本迁移范围。
- 用 `git filter-repo` 清理 `.trellis/scripts/` 会**同步删除该工作树路径**，并重写所有普通 refs（包括预先创建的 annotated backup tags）和清除旧 reflog。操作前必须把工作区脚本（尤其是未提交修改）快照到仓库外；仓库内 tag 不是安全备份。
- 历史验收必须分层：`refs/heads/*` / `refs/tags/*` 应是清理目标；`refs/remotes/origin/main` 可能保留旧远端基线；`refs/codex/turn-diffs/*` 可能是无提交链的 tree 检查点。仅用 `git rev-list --all` 看到路径就断言清理失败，会混淆这三类引用。

### 其他

- `assets/`：静态映射资源（如汉字变体 map），非运行时产物。
- **视频/字幕跨来源扫描的两条不变量**（ADR-0065）：① 首选字幕由名字 / 格式 / 语言**静态确定** —— 本地首选 `stat` 失败时跳过该条目并由删除豁免保住旧行，**不得**改用次选字幕入库（否则同一库会在“首选暂时不可读”时换字幕、下一轮再换回来）；只有远端首选是网络读取，允许降级到下一候选。② 落选字幕只写诊断表 `song_subtitles`，其 `stat` / 读取失败**不**参与删除豁免；把落选字幕失败算进“根不可用”会让删除永久被豁免（ADR-0027 后果 4）。
- **跨来源候选的 stat 时机**：纯本地扫描先静态配对、再只 `stat` 真正参与配对的候选；有 WebDAV 连接时由合并层（`scanVideoLibrary`）在拿到本地 + 远端全部候选后统一配对 / `stat`（`deferVideoStats`）。不要“先 stat 全部候选再配对”—— 孤儿文件失败会把整根冻结为不可用。
- **WebDAV 字幕根排序必须跨连接连续编号**：`sourceRank` 若对每个连接都从同一 offset 起算，不同连接的字幕根会拿到相同 rank，跨连接优先级退化成路径字典序。连接之间必须累加（`nextSubtitleRank += subtitleRoots.length`）。
- **只读 SQLite 连接不能设置 `PRAGMA journal_mode`**：即使连接以 `{ readonly: true }` 打开，执行
  `journal_mode = WAL` 在库尚未是 WAL 时也会尝试写入并抛 `attempt to write a readonly database`。
  读路径不得因为它“只是 PRAGMA”就设置 journal mode；journal mode 只在写连接 / schema 收敛路径设置。
  只读统计 worker 走 `openIndexReadOnce(dbPath, { migrateSchema: false })`，跳过迁移与该 PRAGMA。
- **动态集合不得拼进 GET query**：播放队列的 `songIds` 实测可序列化到 168,956 字符，超过
  HTTP 请求行上限后浏览器报模糊的 `Failed to fetch`（CDP 为 `ERR_FAILED`）。这类运行时集合
  必须走 JSON 请求体（当前 `POST /api/word-stats`），只有小参数走 query。

## 2. 里程碑知识（changelog 摘要，形成于 0.9.x）

> 摘要只覆盖早期演进；0.10 之后的里程碑直接读 `change-log/*`（文件名即一句话摘要）。

- `0.1.x`：Node-first 包架构与 CLI 索引/搜索基线建立。
- `0.2.x – 0.3.x`：桌面壳与模块化 renderer/composables 架构成熟。
- `0.4.x – 0.8.x`：NLP 引擎演进（kuromoji → sudachi → Lindera）与性能架构升级。
- `0.7.x – 0.9.x`：两阶段索引/富集、多语言与汉字变体搜索改进、排序与路由加固。
- `0.9.3`：工程质量加固（质量网、构建链可靠性、安全性收紧）。
