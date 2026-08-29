# Implement: 侧边栏收起展开与顶部菜单栏重构

## 执行顺序

### Step 1: App.vue 布局重构
- 将顶层结构改为 flex row：SidebarNav (全高) + 右侧 flex-col (TitleBar + main)
- 新增 `sidebarCollapsed` ref，从 localStorage 初始化
- 新增 watch 持久化到 localStorage
- 传递 collapsed/toggle 给 SidebarNav

### Step 2: SidebarNav.vue 收起/展开功能
- 接收 `collapsed` prop
- 根 aside 动态宽度 + transition
- Logo 区收起时隐藏文字
- 导航项收起时隐藏 label，图标居中
- 底部添加切换按钮（ChevronLeft/ChevronRight）
- emit toggle-collapse

### Step 3: CustomTitleBar.vue 微调
- 确认应用菜单下拉定位在新布局下正确
- 如有偏移则调整 absolute 定位的 left 值

### Step 4: 验证
- `pnpm --filter @okashi/desktop build` 确认无构建错误
- 通过 Playwright Electron 或手动验证：
  - 侧边栏收起/展开切换
  - 标题在内容区居中
  - 所有视图切换正常
  - 窗口控制按钮正常
  - localStorage 持久化

## 回滚点

每步完成后可独立提交。若 Step 2 出问题可仅回退 SidebarNav 改动而不影响布局重构。
