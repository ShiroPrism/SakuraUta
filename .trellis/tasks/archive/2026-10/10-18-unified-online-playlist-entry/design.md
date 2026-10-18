# 设计：在线歌单页统一网易云账号与导入入口

## 1. 目标形态

### 1.1 顶层视图

侧栏从九项减为八项：

```
搜词 / 歌曲 / 文件夹 / 在线歌单 / 歌词统计 / 五十音 / 分词 / 设置
```

`ViewId` 删除 `'import'`。`/import` 不再注册路由，未知路径按现有 catch-all 回到搜词。

### 1.2 在线歌单页

```
┌──────────────────────────────────────────────────────────────┐
│ 左栏列表      │ 右栏内容壳                                      │
│ N 个歌单 · M 首│ 在线歌单             [网易云：未登录] [添加]   │
│              ├───────────────────────────────────────────────┤
│              │ 右栏详情 / 空态                                │
│              │                                               │
└──────────────────────────────────────────────────────────────┘
```

页面自身不滚动；左栏、右栏各自内部滚动。页面身份、账号状态与「添加在线歌单」收在右栏内容壳的 40px 顶行，不再占全宽页头。任务状态是 Teleport 到 body 的右下固定浮层（84px 播放条上方），不占文档流；状态属于页面，不属于弹窗。

### 1.3 两个弹窗

两个弹窗各自独立，互斥打开（打开一个即关闭另一个），不做嵌套 Dialog：

| 弹窗 | 标题 | 承载 |
| --- | --- | --- |
| 登录弹窗 | `网易云账号` | 账号状态、扫码、刷新、退出、账号歌单 / 我喜欢的音乐（已登录） |
| 导入弹窗 | `添加在线歌单` | 未登录引导、链接导入、运行中进度 |

使用现有 `Dialog` / `DialogContent` / `DialogScrollContent`，不另写弹层。

导入弹窗宽于默认 `sm:max-w-lg`，使用 `sm:max-w-[760px]`；登录弹窗使用 `sm:max-w-[560px]` 容纳账号歌单。两弹窗外层均受视口高度约束且禁止整体滚动，标题头固定；两个弹窗都仅内容区纵向滚动，横向禁止滚动。二维码保持白底。

## 2. 状态所有权

不把 `useImport` 搬进弹窗组件。弹窗只收 props / emits，状态继续由组合根持有，并经 `useViewBindings` 投影。

### 2.1 新增薄编排

新增 `useOnlinePlaylistEntry`（暂定名）只负责在线歌单页的“入口编排”：

- 登录弹窗 / 导入弹窗两个独立开关与互斥切换；
- 右栏紧凑顶行的账号状态（复用 `useNeteaseAccount`）；
- 导入任务的页面级摘要；
- 导入完成后的刷新与选中回调。

它不复制 `useImport` 的轮询、也不复制 `useRemotePlaylists` 的取数。

### 2.2 既有 owner 保持

| 能力 | owner |
| --- | --- |
| 导入预览 / 启动 / 取消 / 状态轮询 | `useImport` |
| 网易云账号会话 UI 状态、扫码轮询 | `useNeteaseAccount` |
| 在线歌单列表 / 详情 / 同步 / 下载 | `useRemotePlaylists` |
| 两个弹窗开关、互斥切换、任务浮层摘要 | `useOnlinePlaylistEntry` |
| 路由选择 / query | `useAppNavigation` |

### 2.3 避免第二份账号状态

顶行账号状态与弹窗内账号面板必须读取同一份账号状态，不得各自实例化两份 `useNeteaseAccount` 再靠事件同步。

推荐形状：

- 账号状态 owner 上移到组合根（或由新的入口编排 composable 创建并向下提供）；
- `NeteaseAccountPanel` 只承载登录动作；账号歌单列表拆到 `NeteaseAccountPlaylists`，由登录弹窗组合；
- 避免两个实例分别持有 `qr / status / playlists`。

这是本任务最关键的状态边界；实现时先做单一 owner，再拆 UI。

## 3. 导入任务生命周期

### 3.1 活跃判据

当前 `useImport` 以 `currentView === 'import'` 决定是否轮询。改为：

```ts
isActive: computed(() => nav.currentView.value === 'playlists')
```

页面离开时停轮询、保留状态；回到页面且仍 running 时续上。关闭弹窗不改变 `isActive`，因此任务继续可见、继续轮询。

### 3.1.1 锁判据（2026-10-18 修订）

渲染层不得以缓存的 `isRunning` 直接拒绝一次导入：

- 提交前必须 `await` 一次 `/api/import/status`，以后端快照裁决；
- 后端 `running` 才提示「已有导入任务正在运行」；
- `/api/import/start` 的 409 仍是最终权威（并发窗口里可能刚好被占住）；
- 轮询遇到网络错误时，若状态仍为 `running` 必须继续重试，不得让本地状态永久冻结；
- 后端对齐时先自增轮询世代号，防止仍在飞的旧响应把新快照覆盖回旧 `running`。

### 3.2 弹窗与进度

- 任一弹窗打开且任务 running：只在弹窗内显示进度区，右下浮层不显示。
- 两个弹窗都关闭且任务 running：右下任务浮层显示进度。
- 弹窗再次打开：若 running，仍显示进度；若终态，不自动展示历史结果。
- 任务浮层保留最近一次终态，直到下一次任务或用户关闭。

### 3.3 完成落点

`useImport` 在 online 任务进入 `done` 时发出一次“完成事件”，由入口编排调用：

1. `useRemotePlaylists.refresh()`；
2. 从刷新后的列表中找到对应歌单；
3. `navigateToPlaylist(rowId)`；
4. 右下任务浮层显示完成摘要。

匹配身份优先使用导入结果的服务端字段；若当前响应没有 rowId，则以 `provider + externalPlaylistId` 匹配。不得用名称作为唯一身份。

### 3.4 取消与失败

- 取消：保留 `useImport.cancel()`；终态 `cancelled` 在右下任务浮层可见。
- 失败：任务浮层显示显式错误并使用危险态；不吞成空列表。
- 关闭弹窗不得触发 `cancel()`。

## 4. 单平台输入守卫

renderer 不解析平台域名；只做“是否像网易云歌单引用”的轻量格式门禁：

- 允许纯数字歌单 ID；
- 允许 `music.163.com` / `163cn.tv` 等网易云歌单链接；
- 其他可识别为外部音乐平台的链接（QQ / 酷我 / 酷狗）直接提示“当前仅支持网易云歌单”，不发请求；
- 无法识别时仍交给现有 `/api/import/preview`，由 main 返回显式错误。

门禁是 UI 层输入校验，不是第二份平台解析真相。真正的平台解析仍只在 `music-import`。

## 5. 关闭旧页与迁移表

| 旧位置 | 处理 |
| --- | --- |
| `router.ts` 的 `import` 侧栏项 / 路由 / `ImportView` import | 删除 |
| `types/ui.ts` 的 `'import'` | 删除 |
| `useAppNavigation.PAGE_TITLES.import` | 删除 |
| `useViewBindings` 的 `case 'import'` | 删除；导入投影并入 `case 'playlists'` |
| `App.vue` 的 `useImport.isActive` | 改为 `playlists` |
| `ImportView.vue` | 删除；可复用的行投影 / UI 片段拆成组件 |
| `NeteaseAccountPanel.vue` | 保留为登录弹窗正文；账号 owner 上移 |
| `NeteaseAccountPlaylists.vue` | 新增；账号歌单 / 我喜欢的音乐区块，挂在登录弹窗 |
| `check-app-shell` 的 `CORE_VIEWS` | 删除 `import`，文案由九改八 |
| `check-prototype-pages-removed` 的 side bar 期望 | 同步为八项、文案「在线歌单」 |
| `import-unified-list.test.mjs` | 不再读 `ImportView.vue`；改读新组件，或保留纯数据测试并删除结构守卫 |

## 6. 组件拆分

建议新增：

- `components/playlists/NeteaseLoginDialog.vue`：登录弹窗壳（账号面板 + 账号歌单）；
- `components/playlists/AddOnlinePlaylistDialog.vue`：导入弹窗壳与区块编排；
- `components/playlists/OnlinePlaylistLinkImport.vue`：链接输入、预览、进度、取消；
- `components/playlists/OnlinePlaylistTaskStatus.vue`：Teleport 到 body 的右下任务浮层；
- `components/playlists/OnlinePlaylistPageHeader.vue`：右栏内容壳内的 40px 紧凑顶行。

`NeteaseAccountPanel.vue` 可保留原名，改为受控组件（props + emits），不再自己 `useNeteaseAccount()`；账号歌单列表拆成 `NeteaseAccountPlaylists.vue`，同样只读同一份 owner。

不要求机械拆成上面全部文件；目标是让弹窗壳不持有导入状态机，且旧 `ImportView` 的逐曲列表只有一份实现。

## 7. 样式与交互

- 紧凑顶行使用现有 `--ok-*` 令牌与既有按钮形制，高 40px，位于右栏内容壳而非全宽页头。
- 「添加在线歌单」是页面唯一品牌 CTA。
- 账号状态用紧凑 chip / button：未登录中性色，已登录品牌弱底，stale 用 `--ok-danger`。
- 弹窗内不重复页面级 CTA；账号、导入、取消使用 secondary / ghost。
- 二维码保持白底与固定 160px 显示尺寸。
- 错误文本必须自带颜色类，不能依赖继承。
- 弹窗使用 `DialogScrollContent` 做外层视口约束；仅内容区纵向滚动，禁止页面级与弹窗整体滚动。

## 8. 数据与 API

- `remote_*` schema、`/api/remote-playlists*`、`/api/netease-auth/*`、`/api/import/*` 均不改形状。
- landing 模式保留，但 renderer 不暴露入口。
- 不新增 IPC、package 或第二条业务传输。
- `useImport` 可增加一个纯 renderer 的完成回调 / 事件，不需要服务端字段变更。

## 9. 兼容与删除策略

- 项目未发布，删除 `/import`，不做 redirect。
- 老 localStorage 中的 `#/import` 被现有白名单拒绝，回到搜词；不额外迁移。
- 非网易云 provider 保留，不迁移、不删除。
- landing API 保留，避免把 UI 收敛扩大为跨包删除。

## 10. ADR 与术语

- 新增 ADR-0046：在线歌单作为唯一外部内容入口。
- 修订 ADR-0045 §6：登录入口从 `ImportView` 改为在线歌单页的「网易云账号」登录弹窗（账号歌单同在登录弹窗）。
- glossary 更新「导入」「在线歌单」「账号连接」的入口描述。
- 前端 spec 更新 playlist 条目与 App Shell 项数。
- `CONTEXT.md` 术语不需要新增；如入口描述涉及领域语义，只改措辞，不写实现细节。

## 11. 风险与取舍

| 风险 | 处置 |
| --- | --- |
| 两个 `useNeteaseAccount` 实例状态分裂 | 单一 owner，面板受控化 |
| 关闭弹窗导致任务不可见 | 右下固定任务浮层 + `isActive` 绑 `playlists` |
| 完成后找不到新歌单 | 用 provider + externalPlaylistId 匹配，不用名称 |
| 行投影组件仍绑死旧 View | 先抽纯 UI，再删旧 View |
| 检查脚本硬编码九项 | 同批更新 `check-app-shell` / `check-prototype-pages-removed` |
| 非网易云历史数据崩页面 | 保留 provider 展示与降级，不假设只为 netease |

## 12. 验证设计

静态：

- `pnpm check:app-shell`
- `pnpm check:prototype-pages`
- `pnpm check:renderer`
- `pnpm check:architecture`
- `pnpm --filter @okashi/desktop build`

组件 / composable：

- 单平台输入守卫纯函数测试；
- 账号单一 owner 的行为测试或结构守卫；
- 导入完成匹配 provider + externalPlaylistId 的纯函数测试；
- 行投影测试改读新组件或纯数据模块。

实机：

1. 未登录进入在线歌单页，右栏紧凑顶行显示未登录；
2. 打开弹窗扫码登录，顶行即时变为昵称；
3. 从「我的歌单」导入，关闭弹窗，右下任务浮层继续推进；
4. 完成后列表刷新并自动选中新歌单；
5. 粘贴网易云链接预览并导入；
6. 粘贴 QQ / 酷我 / 酷狗链接，提示仅支持网易云且不发请求；
7. 再次打开弹窗，运行中显示进度、终态不占据弹窗；
8. 退出登录，顶行即时变为未登录；
9. 空态文案指向「添加在线歌单」；
10. 控制台零 error，在线歌单页刷新/重启后选中与路由正常。
