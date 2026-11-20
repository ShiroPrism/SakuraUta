# 词频统计页性能与筛选重构

## Goal

把「歌词统计」页改造成真正可用的「词频统计」页：首屏和翻页不再为每一页重跑全库聚合；用户可以用日语五十音或英语 A-Z 首字筛选词表，也可以只看出现一次的单词；列表用固定行高虚拟滚动，长时间滚动也不会把上万行 DOM 堆进页面。

## Constraints

- 项目尚未发布、没有真实用户。本次按**完整重构**处理：**不为旧 API、旧缓存、旧分页行为、旧 `count` 兼容别名、旧 GET 调用方式或旧数据库写迁移代码**。
- 内部标识保持不变：路由 `word-stats`、类型前缀 `WordStats*`、端点路径 `/api/word-stats`。只把用户可见文案改为「词频统计」。
- 统计的**唯一真相仍然是 `lyric_tokens`**。新表是可重建的派生数据，不得成为第二份歌词/词性真相。
- 派生聚合只在索引族 worker 内重建；读路径不写索引库。统计读连接仍走 `main/services/indexDb.ts` 的唯一入口。
- 首屏 P95 ≤ 500ms；翻页 P95 ≤ 150ms；500 首播放队列首屏允许 ≤ 250ms；单曲范围 ≤ 100ms；任意时刻列表 DOM 行数 ≤ 50。
- 不允许为了「兼容旧逻辑」保留第二套查询实现、第二套缓存或双 GET/POST 解析。

## Requirements

### R1 文案

- 侧栏菜单、顶栏页面标题、页面内空态/说明中面向用户的「歌词统计」统一改为「词频统计」。
- 内部路由、文件名、API 路径、数据库表名不因品牌文案改名。

### R2 性能与数据架构

- 新增三张索引库派生表：按歌的词聚合、曲库词表（按词性口径）、曲库汇总。
- 索引族在 `index` / `rebuild` / `enrich` / `reproject` 真正改变 token 的收尾处重建派生表；`backfill` 与纯 `import-online` 不重建。
- 曲库范围直接读曲库词表；播放队列/当前歌曲范围读按歌聚合表并在 worker 内汇总。
- 统计 worker 改为长驻只读 worker，索引库连接只开一次；请求可取消、可被新请求取代。

### R3 API 与响应

- `/api/word-stats` 改为 **POST-only**，请求体携带所有参数；不再保留 GET 分支。
- 请求新增 `initial`（首字）与 `singleOnly`（只出现一次）；`initial` 缺省表示全部，`singleOnly` 缺省为 false。
- 响应保留 `totalSongs` / `totalCount` / `totalWords` / `hasMore` / `entries`，新增 `matchedWords`。
- `totalWords` 是参与汇总和占比分母的词数（忽略 `singleOnly`）；`matchedWords` 是应用全部筛选后的词数（含 `singleOnly`），用于 `hasMore` 和底部计数。
- 删除 entry 上的 `count` 兼容别名；renderer 只读 `tokenCount`。

### R4 首字筛选

- 语言为日语时按**读音首字**筛选，而不是书写形首字；汉字词按读音归类。
- 日语弹窗提供 46 个基本假名 + 「全部」+「其他」。片假名归一为平假名；浊音/半浊音/小写假名归入基本假名（が→か、ぱ→は、ゃ→や、っ→つ、ゔ→う）；非假名开头归「其他」。
- 语言为英语时按词典形首字母 A–Z 筛选，大小写不敏感；不提供「#」分类，数字/符号开头只在「全部」中出现。
- 首字筛选与范围、语言、词性、单次词全部 AND 组合。
- 切换日语/英语时首字重置为「全部」；其他筛选保留。首字筛选跨页面导航保留。
- 首字筛选改变顶部汇总与占比分母。

### R5 只出现一次

- 「只出现一次」定义为当前统计范围内 `tokenCount = 1`，不是 `songCount = 1`。
- 它只筛列表行，不改变顶部汇总与占比分母；界面必须明确「仅显示出现 1 次的词」。
- 开启后所有行的歌曲数/次数都为 1，最终排序退化为词形升序（现有排序仍可作为前置键）。
- 该筛选适用于整个曲库、当前播放队列、当前歌曲三个范围。

### R6 虚拟滚动

- 统计页使用与歌曲页同形的固定行高窗口化：行高 44px、可视区 ± 6 行 overscan，只渲染窗口内行。
- 首屏与后续分页均按 500 条/页；距底部约一屏时预取下一页；去掉「加载更多」按钮式尾部。
- 列表保留表格语义（`role=table/row/columnheader/cell`），长单词/读音/罗马音/词性截断并带 `title`。
- 筛选变化重置到顶部；同参数重新进入页面保留滚动；曲库版本变化时清缓存并重取。

### R7 状态与刷新

- `useWordStats` 持有范围、语言、词性、排序、首字、单次词、已加载条目、汇总与分页状态。
- 曲库 token 版本变化时作废缓存；播放队列签名变化只作废 playlist 缓存；当前媒体变化只作废 media 缓存。
- 进入词频统计页仍先对齐曲库版本；重建期间不取数，重建结束后自动补取。

### R8 文档与验证

- 新增 ADR-0071；在 ADR-0013 末尾追加修订注记，说明「不物化统计表」的旧前提已被真实数据推翻。
- 更新 `docs/glossary.md` 与 `CONTEXT.md` 的「首字筛选」「单次词」术语。
- 更新 `project-verify` 的 packages / desktop-index 验证项，并在 `change-log/` 写本次行为变化。
- 包级测试、renderer 测试、handler 测试、索引器测试、架构门禁、桌面端 build 与实机验证全部留证据。

## Acceptance Criteria

- [ ] **AC1 文案**：侧栏与顶栏均显示「词频统计」；当前用户可见文案中不再出现「歌词统计」；`word-stats` / `WordStats*` / `/api/word-stats` 保持不变。
- [ ] **AC2 API**：`POST /api/word-stats` 接受 `lang/scope/pos/sort/initial/singleOnly/limit/offset/songIds/songId`；GET 返回 405；响应含 `matchedWords`，entry 不再含 `count`。
- [ ] **AC3 曲库性能**：真实库（当前约 93 万 token）曲库范围首屏 P95 ≤ 500ms、翻页 P95 ≤ 150ms；查询不再对 `lyric_tokens` 做每页全量 `GROUP BY`。
- [ ] **AC4 队列/单曲性能**：500 首队列首屏 ≤ 250ms；单曲范围 ≤ 100ms；后续页命中缓存后 ≤ 50ms。
- [ ] **AC5 虚拟列表**：任意滚动位置 DOM 行数 ≤ 50；列表仍可键盘/鼠标操作；长文本截断有 `title`；滚动到接近底部自动取下一页。
- [ ] **AC6 日语首字**：按读音首字筛选；が→か、ぱ→は、ゃ→や、っ→つ、ゔ→う、片假名→平假名均实测正确；「其他」包含非假名开头；46 个基本假名之外不出现额外首字按钮。
- [ ] **AC7 英语首字**：A–Z 大小写不敏感；数字/符号开头只在「全部」出现；语言切换后首字重置且弹窗网格切换。
- [ ] **AC8 单次词**：开启后每行 `tokenCount=1`；顶部汇总与占比分母不变；`matchedWords` 与 `hasMore` 正确；排序最终为词形升序。
- [ ] **AC9 组合筛选**：范围、语言、词性、首字、单次词 AND 组合；切换语言重置首字；离开页面返回保留筛选与滚动。
- [ ] **AC10 派生表**：`index/rebuild/enrich/reproject` 在 token 变化后重建三张表；`backfill` 不重建；表缺失时统计端点返回明确的 `not_ready`，不静默返回空结果。
- [ ] **AC11 完整重构**：旧 `count` 别名、GET 分支、旧实时聚合 SQL、旧短生命周期 worker、旧 `useWordStats` 前缀缓存与 offset 丢失 bug 全部删除；不存在第二套统计查询。
- [ ] **AC12 回归**：`pnpm typecheck`、`pnpm test`、`pnpm check:architecture`、`pnpm check:renderer`、`pnpm check:app-shell`、`pnpm check:prototype-pages`、`pnpm check:corpus-revision`、`pnpm --filter @okashi/desktop build` 全绿；打包产物跑一次增量 + 重建 + 取消重建。
- [ ] **AC13 实机**：桌面端验证首屏、滚动、日/英首字、单次词、曲库/队列/单曲范围、行点击词典弹窗与「搜词」跳转；控制台无应用来源 error/warning。
- [ ] **AC14 文档**：ADR-0071、ADR-0013 修订注记、术语表、project-verify references、change-log 与版本号同步完成。

## Non-goals

- 不恢复完整「五十音」页面，也不做 ADR-0048 所说的「按读音浏览」模式；本次只是词频统计上的首字筛选。
- 不在首字弹窗里显示每个首字下的词数。
- 不为播放队列建立持久化物化表；队列范围只做 worker 内按签名缓存。
- 不保留旧库兼容迁移、旧 API 调用方式或旧 `count` 字段。
- 不引入第二套 UI 组件库或新的虚拟列表依赖。
