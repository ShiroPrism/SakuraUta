# 分词词典按需下载：移除内置词典并支持设置页 CJK 下载

## Goal

安装包不再内置任何分词词典；设置页统一管理六套词典（四套日语可下载/可切换，ko-dic / cc-cedict 仅下载）。缺失某语言词典时，索引侧不得把兜底分词结果写进缓存；下载完成后查询侧立即可用，并补齐此前跳过的分词。

## Context

- 当前安装包内置 IPADIC / ko-dic / cc-cedict 三套词典（`apps/desktop/package.json` 的 `extraResources`），首次启动复制到 userData。实测安装目录 resources 约 150MB，userData 再复制一份，词典占用约 300MB。
- 设置页与下载 API 只暴露四套日语词典；ko/zh 在 catalog 中但不可下载（`getDictionaryStatus` 只遍历 `JA_TOKENIZER_DICTIONARIES`，`startDictionaryDownload` 只认这张表）。因此不能先删内置词典。
- `enrichTokens` 在词典缺失时会把 `tokenizeFallback` 结果写进 `line_token_cache`；`LinderaAnalyzer.getLang` 把缺失词典缓存为 `null`，下载后不重载分析器不会恢复。
- 本次不改变：四种日语词典的选择模型（desired/effective + 重建）、两阶段入库、`jp-nlp` 包名、词性着色。

## Scope

### In

1. 设置页/API 支持六套词典：日语四套可选，ko/zh 仅下载。
2. 缺失词典的语言在 enrich 阶段跳过且不写缓存；下载后重载分析器并补 enrich。
3. 安装包移除内置词典与首启复制逻辑；打包校验改为「资源中不得含词典」。
4. 设置页支持删除本地词典（目录 + 当前版本缓存 zip）。
5. 文档 / ADR / change-log 更新。

### Out

- 首次启动引导页 / 新路由（用户明确暂不做）。
- `@okashi/jp-nlp` 改名。
- 词性着色（已冻结）。
- 词典数量缩减（保留四种日语词典）。
- 下载镜像 / 断点续传 / 本地 zip 导入（不在本次）。
- 历史 ADR / change-log / 归档任务的重写。

## Requirements

### R1 设置页资源列表

- 列出全部六套词典，按语言分组：日语四套 + 其他语言（ko/zh）。
- 日语四套保留「选用 / 已选择·待重建 / 使用中」语义；ko/zh 只显示「已下载 / 下载 / 重下」，不显示「选用」，不参与 `desired` / `effective` / `rebuildRequired`。
- 每项显示：label、说明、体积、绑定版本可用性、下载进度、错误、校验值状态。
- 设置页「分词词典」说明文案更新为「日语可选、韩/中仅下载」。

### R2 下载与选择 API

- `GET /api/tokenizer-dictionaries` 返回六项，每项带 `language` 与 `configurable`（或等价字段）。
- `POST /api/tokenizer-dictionaries/download` 接受 catalog 中任意已知 id（含 ko/zh）；未知 id 400；绑定版本不足 400；已有下载 409；重建中 409。
- `POST /api/tokenizer-dictionaries/select` 仍只接受四套日语词典；ko/zh 返回 400。

### R3 缺失词典时的索引语义

- 某语言（ja/ko/zh）词典未安装时，enrich 对该路由的行跳过：不调用分析器、不写 `line_token_cache`、不写入 / 替换 `lyric_tokens`。
- 阶段一入库行为不变（允许写 fallback 占位；展示层继续过滤 `unknown`）。
- 英文与纯符号行行为不变；`route === null` 的现有行为不变。
- 被跳过行的数量不计入本轮 enrich 的进度分母；不产生「空跑成功」的假象。
- 下载完成后再次 enrich 能处理此前跳过的行；ko/zh 不需要全量重建。

### R4 下载完成后的运行时收敛

- 任意词典下载成功后，查询侧分析器必须重新加载（因为缺失词典会被缓存为 `null`），使新词典立即可用。
- ko/zh 下载成功后自动触发一次 enrich（后台阶段；与现有收尾链合并，不并发）。若当前存在待重建的日语切换，延后到重建链，避免 desired/effective 错配。
- 日语词典下载不自动切换选择；用户仍需「选用 + 重建」。若下载的是非生效日语词典，只完成下载与查询侧重载，不触发 enrich。

### R5 无词典的可见性

- 不加启动引导页；设置页必须清楚显示未安装项。
- 播放面板分词标签在「当前生效日语词典未安装」时显示非阻塞提示，指向设置页；不得把 fallback 当正常结果。
- 分词调试页的「试跑词典」只列日语可配置项，不出现 ko/zh。

### R7 删除本地词典

- 设置页每个「目录可用」的词典提供「删除」动作；点击先确认，确认后删除 `data/dicts/lindera-<id>` 与当前绑定版本的缓存 zip。
- 删除只影响本地词典资产：不删除曲库、索引、已生成的分词结果、其他词典或 `data/user-dict`。
- 下载中 / 重建中 / 索引收尾中禁止删除（HTTP 409）；UI 在下载 / 重建时禁用删除按钮。
- 删除当前生效的日语词典需要更强警告：日语分词 / 注音 / 罗马音会降级，直到重新下载；索引中已有结果保留，不需要重建。
- 删除成功后查询侧重新加载分析器；状态回到未安装 / 不可用；ko / zh 删除后后续 enrich 按缺语言跳过，已有 token 保留。

### R6 打包与文档

- `apps/desktop/package.json` 的 `extraResources` 不再包含任何 `lindera-*` 词典；`workspaceConfig` 不再复制内置词典；`data/dicts` 目录仍在 userData 创建。
- `pnpm check:packaged-desktop` 断言 resources 中不存在任何 `lindera-*` 词典。
- README、`.trellis/spec/guides/repository-architecture-and-operations.md`、当前 AGENTS 的打包 / 词典描述更新。
- 新增 change-log 与 ADR（建议 ADR-0052），说明反转 0.51.0 的内置词典假设与体积 / 离线取舍。
- 历史 ADR、change-log、归档任务不改。

## Acceptance Criteria

- [ ] AC1 全新 userData 启动：resources 无 `lindera-*`；应用能启动；设置页列出六套；分词 / 搜索空态明确提示未安装词典，不崩溃、不静默成功。
- [ ] AC2 设置页下载 IPADIC：进度上行 → installed；`POST /api/tokenize` 返回真实日语 token；索引 / enrich 后播放面板出现真实分词。
- [ ] AC3 缺 ko 词典：含韩文的歌词行在 enrich 后 `line_token_cache` 无对应 key、`lyric_tokens` 无新增真实 token；下载 ko-dic 后自动重载 + enrich，韩文行出现 `lang=ko` 的真实 token。
- [ ] AC4 日语词典切换：选择 UniDic 后 `desired` 变、`effective` 不变、`rebuildRequired=true`；重建后 `effective` 切换、面板就地刷新；下载词典本身不改变选择。
- [ ] AC5 ko/zh 在 UI 无「选用」按钮；调用 select API 返回 400；分词调试页试跑列表不含 ko/zh。
- [ ] AC6 缺日语词典时 enrich 跳过 ja、不写缓存；设置页与播放面板显示未安装提示。
- [ ] AC7 安装包体积对比：resources 不再含词典，安装包 / 安装后占用下降；`pnpm check:packaged-desktop` 通过（含反向断言）。
- [ ] AC8 `pnpm typecheck`、`pnpm test`、`pnpm check:renderer`、`pnpm check:architecture`、`pnpm check:search-recall` 全绿。
- [ ] AC9 既有用户（userData 已有词典）升级后不重新下载、`effective` 不变、索引不丢；新装用户走下载路径。
- [ ] AC10 设置页删除已下载词典：确认后目录与当前版本缓存 zip 消失，状态变为未安装/不可用；删除生效日语词典后播放面板出现缺词典提示，重新下载后恢复；下载 / 重建 / 索引中删除返回 409。

## Constraints

- 业务通道只走 HTTP；不得新增 IPC 业务方法；renderer 只经 `apiClient.ts`。
- 下载 / 校验 / 解压必须复用 `packages/jp-nlp/src/dict-install.ts`，不得写第二套。
- 字段映射继续 schema-driven；不得硬编码词典字段位。
- 「某语言是否可用」的判据必须是目录完整性（引擎实际读取的文件齐备），不能直接用 `inspectDictionary().upToDate`（pin 不一致会把手工 / 旧目录误判为不可用）。
- 下载完成钩子不得让 `dictionaryAssets` 反向依赖 `searchRuntime` / `libraryIndexer`；在 `apiServer` 组合。
- `initializeServices` 的重入必须串行化，避免并发 terminate。
- 不改变阶段一（ADR-0007）与远程投影的既有语义；只改 enrich 的跳过 / 缓存写入。
- 不新增启动引导页 / 路由；不重命名 `jp-nlp`；不碰词性颜色。

## Notes

- 本次的核心风险不是「下载」，而是「缺失词典时的派生数据不可逆污染」：enrich 会把 fallback 写进 `line_token_cache`，而 rebuild 不清该表。因此跳过必须在写缓存之前。
- 既有 `line_token_cache` 中历史 fallback 行不在本次自动清理范围；需要时通过清缓存 / 重建恢复。
- 不内置词典后，首次启动无网络时应用仍可扫描 / 播放，但分词、注音、罗马音与基于分词的搜索会降级；这是本次明确接受的取舍。
