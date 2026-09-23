# verification.md — 0.34.0 移除三个原型页（实测记录）

> 由主会话在交付前跑出，未做人工润色。
> 环境：Windows + 用户交互式终端里的 dev 实例（CDP `127.0.0.1:9222`、后端 `127.0.0.1:3001`；曲库 revision 42、1838 首）。
> 时间：2026-09-23 23:04:09 +0800

## 1. 静态门禁

```text
$ pnpm --filter @okashi/desktop build
transforming...
[32m✓[39m 2582 modules transformed.
rendering chunks...
[2m../../out/renderer/[22m[32mindex.html                 [39m[1m[2m    0.42 kB[22m[1m[22m
[2m../../out/renderer/[22m[35massets/index-BPbcBeI1.css  [39m[1m[2m  103.72 kB[22m[1m[22m
[2m../../out/renderer/[22m[36massets/index-B33y6hqF.js   [39m[1m[33m1,253.04 kB[39m[22m
[32m✓ built in 10.65s[39m

$ pnpm check:prototype-pages
✔ A. 侧栏恰好 7 项，id 与 label 序列固定（搜词在首项） (4.8684ms)
✔ B. 路由契约：/ 重定向到 /search，已删路由与 name 零残留 (1.0353ms)
✔ C. ViewId 联合类型与侧栏 id 集合完全一致 (0.6408ms)
✔ D. 死符号零命中（含仅对 apps/desktop/src 生效的 'home'） (573.1471ms)
✔ E. 禁区：词频统计的 'playlist'（= 播放队列）未被误删 (1.7616ms)
ℹ pass 5
ℹ fail 0

$ 既有脚本（确认未受牵连）
check:playback-interlude -> ℹ pass 11 ℹ fail 0 
check:library-roots      -> ℹ pass 9 ℹ fail 0 
check:theme-tokens       -> ℹ pass 4 ℹ fail 0 
```

## 2. 新脚本的「旧行为对拍」

在仓库的临时副本上注入回退（不动工作区），确认脚本**变红**后撤除：

```text
① 侧栏加回 home 项（单引号）        → A/B/D 红
② 侧栏加回 home 项（双引号写法）    → A/D 红   ← 专堵一条曾经存在的假绿路径
③ ViewId 加回 | 'home'            → C/D 红
④ App.vue 塞一行引用已删 composable → 只 D 红
撤除后基线副本 5/5 全绿。基线 blob 前缀：router.ts=7ec48227 / types/ui.ts=952abc27 / App.vue=1061dc60
```

## 3. 实机探针（scripts/probe-34-landing-page.mjs，`pnpm probe:landing`）

```text
→ attach: http://127.0.0.1:5173/#/search

✔ AC1 侧栏恰好 7 项且顺序为 搜词/歌曲/文件夹/歌词统计/五十音/分词/设置  — 实际 ["搜词","歌曲","文件夹","歌词统计","五十音","分词","设置"]
✔ AC2 无 hash + 无存储 → 落地 #/search  — hash=#/search
✔ AC2 侧栏高亮 = 搜词（aria-current="page"）  — 选中 ["搜词"]
✔ AC2 标题栏中段 = 搜词  — header="搜词"
✔ AC3 陈旧深链 #/home → #/search  — hash=#/search
✔ AC3 陈旧深链 #/import → #/search  — hash=#/search
✔ AC3 陈旧深链 #/playlists → #/search  — hash=#/search
✔ AC3 陈旧深链 #/playlists/1 → #/search  — hash=#/search
✔ AC3 上述深链期间 console 零 error/exception
✔ AC4 陈旧导航存储 {"hash":"/home"} → #/search  — hash=#/search
✔ AC4 陈旧导航存储 {"hash":"/playlists/1"} → #/search  — hash=#/search
✔ AC4 陈旧导航存储 {"currentView":"playlists"} → #/search  — hash=#/search
✔ AC4 带 query 的 ?dir= 仍被种回 URL（ADR-0035 不回归）  — hash=#/folders?dir=__probe_not_a_real_dir__
✔ AC4 陈旧导航存储期间 console 零 error/exception
✔ AC7 点侧栏「搜词」→ 该页高亮  — hash=#/search 选中=["搜词"]
✔ AC7 点侧栏「歌曲」→ 该页高亮  — hash=#/library 选中=["歌曲"]
✔ AC7 点侧栏「文件夹」→ 该页高亮  — hash=#/folders 选中=["文件夹"]
✔ AC7 点侧栏「歌词统计」→ 该页高亮  — hash=#/word-stats 选中=["歌词统计"]
✔ AC7 点侧栏「五十音」→ 该页高亮  — hash=#/gojuuon 选中=["五十音"]
✔ AC7 点侧栏「分词」→ 该页高亮  — hash=#/tokenize 选中=["分词"]
✔ AC7 点侧栏「设置」→ 该页高亮  — hash=#/settings 选中=["设置"]
✔ AC7 七页切换期间 console 零 error/exception
✔ AC5-a DOM：歌词统计页在，统计范围默认显示「整个曲库」且表格已渲染  — 触发器="整个曲库" 行数=200
✔ AC5-b API：scope=playlist（队列为空）→ 200 + 完整空结构  — status=200 body={"entries":[],"totalCount":0,"totalWords":0}
✔ AC5-c API：scope=playlist + 真实 songId → 200 且真取到词  — songId=jp/13.3g - 潜在的なアイ status=200 entries=3
ⓘ 统计范围下拉（信息项，**不是判据**）：reka-ui 的列表在 portal 里且要真实 pointer 序列，CDP 合成点击打不开它 —— 打开=true 选项=[] 点选=false 标签="整个曲库"。该范围是否可用由 AC5-b/AC5-c 的 API 断言直接证明。
✔ AC5-d 统计页期间 console 零 error/exception
✔ AC9 搜索仍能返回命中行（结果面板与 SongHitsCard 未被牵连）  — 输入=submitted 命中行=1902
✔ AC9 点命中 = 命中选中生效（右栏从空态切到命中上下文；单句试听这条边仍通）  — 点击=true 右栏已变=true
ⓘ 命中行 aria-current：未标记（既有缺口：SearchResultsPanel 未传 activeHitTime，非本版引入）
✔ AC9 搜索/点命中期间 console 零 error/exception
✔ AC10 「入队播放」仍能打开全屏播放面板  — 按钮=clicked 面板在 DOM=true
✔ AC10 关面板后回到搜词页且面板已卸载  — 点关闭=true 已卸载=true hash=#/search
✔ AC10 开关面板期间 console 零 error/exception

✔ 全部通过（共 32 项）
ℹ 捕获到 10 条 warning（不判失败，用 --keep-console 看明细）
```
