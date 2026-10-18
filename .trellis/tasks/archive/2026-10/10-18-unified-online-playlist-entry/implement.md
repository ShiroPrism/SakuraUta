# 实施清单：在线歌单页统一网易云账号与导入入口

> 前置：任务状态必须为 `in_progress`；开始改代码前先读 `apps/desktop/AGENTS.md` 与 `.trellis/spec/frontend/index.md`。

## 阶段 0：基线与保护

- [x] 确认工作树干净，记录当前 `pnpm check:app-shell`、`pnpm check:renderer`、`pnpm check:architecture` 基线。
- [x] 记录当前侧栏八/九项与 `ImportView` 引用清单。
- [x] 新建 ADR-0046 草稿，先写决策与替代方案，不写实现细节。

验证：

```bash
pnpm check:app-shell
pnpm check:renderer
pnpm check:architecture
```

回滚点：仅文档改动，删除草稿即可。

## 阶段 1：状态所有者与纯逻辑

- [x] 新增 `useOnlinePlaylistEntry`（或等价命名），负责弹窗开关、账号状态投影与右下任务摘要。
- [x] 把 `useNeteaseAccount` 提升为单一 owner；`NeteaseAccountPanel` 改为受控组件。
- [x] 新增网易云输入守卫纯函数，并为 QQ / 酷我 / 酷狗 / 网易云 / 纯数字 / 未知输入写测试。
- [x] 新增“导入完成 → 匹配在线歌单”纯函数，身份为 `provider + externalPlaylistId`。
- [x] 为 `useImport` 增加完成通知，不改变轮询与 API 契约。

验证：

```bash
pnpm check:renderer
pnpm --filter @okashi/desktop typecheck
```

回滚点：新增模块与测试，未改路由/页面；删除新模块即可。

## 阶段 2：UI 组件

- [x] 抽取链接导入区组件，复用 `importRows`，不再依赖 `ImportView`。
- [x] 构建 `NeteaseLoginDialog`（账号面板 + 账号歌单）与 `AddOnlinePlaylistDialog`（未登录引导 / 链接导入 / 运行中进度）。
- [x] 两个弹窗互斥打开；未登录时导入弹窗可跳转登录弹窗；关闭登录弹窗取消二维码轮询。
- [x] 构建右栏 40px 紧凑顶行入口与账号状态 chip。
- [x] 构建 Teleport 到 body、固定在播放条上方的任务浮层。
- [x] 添加弹窗外层禁止整体滚动，固定标题头，仅内容区纵向滚动且禁止横向滚动。
- [x] 更新空态文案。
- [x] 弹窗关闭不取消任务；运行中重开仍显示进度。
- [x] 外部任务浮层仅在两个弹窗都关闭后显示。
- [x] 导入锁先 await 后端 `/api/import/status` 再裁决；轮询断链自动续期；409 作为最终权威。

验证：

- 组件级静态检查；
- 开发实例手动打开弹窗，确认二维码、滚动、关闭/重开、错误颜色。

回滚点：新组件尚未接入在线歌单页时可单独回退。

## 阶段 3：接入在线歌单页

- [x] `PlaylistView` 在右栏内容壳增加 40px 紧凑顶行，并接入弹窗与右下任务浮层。
- [x] `useViewBindings` 的 `case 'playlists'` 投影新增所需状态与动作。
- [x] `useImport.isActive` 改为 `nav.currentView === 'playlists'`。
- [x] 导入完成后刷新列表、匹配歌单、`navigateToPlaylist(rowId)`。
- [x] 确认关闭弹窗不停止轮询。

验证：

```bash
pnpm check:app-shell
pnpm check:renderer
pnpm --filter @okashi/desktop build
```

实机：未登录 / 登录 / 账号歌单导入 / 链接导入 / 关闭弹窗进度 / 完成自动选中。

回滚点：保留旧 `ImportView` 文件但路由已切换时可快速回退；确认行为后再删除。

## 阶段 4：删除旧页与更新检查

- [x] 删除 `ImportView.vue`。
- [x] 删除 `import` 的 `ViewId`、侧栏项、路由、`PAGE_TITLES`、绑定表 case。
- [x] 删除 `Download` 图标仅用于导入侧栏的残留（若仍被页面用作下载按钮则保留）。
- [x] `check-app-shell` 的 `CORE_VIEWS` 删除 `import`，九改八。
- [x] `check-prototype-pages-removed` 的侧栏期望改为八项与「在线歌单」。
- [x] `import-unified-list.test.mjs` 改读新组件/纯模块，移除对 `ImportView.vue` 的路径依赖。
- [x] 全仓 `rg "ImportView|/import|id: 'import'|label: '歌单'"` 收口。

验证：

```bash
pnpm check:app-shell
pnpm check:prototype-pages
pnpm check:renderer
pnpm check:architecture
```

回滚点：本阶段只删旧入口；若检查失败，先恢复路由壳，不恢复页面 UI。

## 阶段 5：文档与术语

- [x] ADR-0046 定稿：入口收敛、登录 / 导入两个互斥弹窗、单平台可见面、未发布删除策略、landing 保留。
- [x] 修订 ADR-0045 §6 登录入口。
- [x] 更新 `docs/glossary.md` 的「导入」「在线歌单」「账号连接」入口描述。
- [x] 更新 `.trellis/spec/frontend/index.md` 的 playlist 段落与页面数。
- [x] 更新 `CONTEXT.md` 入口措辞（如需要，仅领域语义）。
- [x] 更新 `apps/desktop/AGENTS.md` 中涉及 ImportView / 导入页的验证语句。
- [x] 新增 `change-log/<version>.md`；版本按功能重构提升次版本，建议 `0.49.0`，以仓库当前版本为准。

验证：

```bash
rg -n "ImportView|导入页|九项|九页|歌单.*导入" AGENTS.md apps/desktop/AGENTS.md docs .trellis
```

回滚点：文档可独立回退，不影响代码。

## 阶段 6：全量验证

- [x] `pnpm typecheck`
- [x] `pnpm test`
- [x] `pnpm check:architecture`
- [x] `pnpm check:app-shell`
- [x] `pnpm check:prototype-pages`
- [x] `pnpm check:renderer`
- [x] `pnpm --filter @okashi/desktop build`
- [x] 启动 Electron，逐项跑设计文档 §12 的十项实机回归（真实扫码账号链路除外，原因见 change-log）；补验弹窗滚动边界、右下浮层与 40px 顶行实测。
- [x] 浏览器联调模式只验页面加载 + 控制台无 error。

## 提交拆分

1. `docs:` ADR-0046 与 ADR-0045 修订、glossary、Trellis spec、change-log；
2. `feat(desktop):` 单一账号 owner、入口编排、输入守卫、纯逻辑测试；
3. `feat(desktop):` 弹窗、40px 紧凑顶行、右下任务浮层、在线歌单页接入；
4. `refactor(desktop):` 删除 ImportView 与旧导航，更新检查脚本。

注意：

- 若涉及文件重命名，单独 `git mv` 提交，不混入内容修改。
- 不提交运行时截图、日志或临时夹具。
- 不在本任务删除 `music-import` provider 或 landing API。
