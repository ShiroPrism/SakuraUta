# Design: 侧边栏收起展开与顶部菜单栏重构

## 布局结构变更

### 当前结构
```
div.okashi-theme (h-screen w-screen)
  ├── background layer (absolute z-0)
  ├── rebuild notification (absolute z-50)
  ├── CustomTitleBar (z-20, h-38px, full width)
  └── div.flex.flex-col (h-[calc(100vh-38px)])
       ├── div.flex
       │    ├── SidebarNav (w-220px, h-full of parent)
       │    └── main (flex-1)
       ├── spacer (h-84px)
       └── audio
```

### 目标结构
```
div.okashi-theme (h-screen w-screen)
  ├── background layer (absolute z-0)
  ├── rebuild notification (absolute z-50)
  ├── div.flex (h-screen)                    ← 新的顶层 flex 容器
  │    ├── SidebarNav (z-30, h-screen, w-220/60px)  ← 全高，高于 title bar
  │    └── div.flex.flex-col (flex-1, h-screen)     ← 右侧内容柱
  │         ├── CustomTitleBar (h-38px)
  │         └── main (flex-1)
  ├── spacer (h-84px)
  └── audio + Teleport components
```

关键变化：
- SidebarNav 提升到与 CustomTitleBar 同级，用 z-index 覆盖其左侧
- CustomTitleBar 自然只占据右侧 flex-1 区域
- 整个右侧（title bar + main）作为一个 flex-col 容器

## 组件改动

### SidebarNav.vue

**新增 props：**
- `collapsed: boolean` — 控制收起状态

**新增 emits：**
- `toggle-collapse` — 切换按钮触发

**模板改动：**
- 根 `<aside>` 宽度从固定 `w-[220px]` 改为动态：`w-[220px]` / `w-[60px]`，加 `transition-all duration-200`
- Logo 区：收起时隐藏文字（`overflow-hidden` + `w-0` 或 `v-show`）
- 导航项：收起时隐藏 `<span>` 标签，仅保留图标居中
- 底部添加切换按钮（ChevronLeft / ChevronRight 图标）
- 收起态导航按钮改为 `justify-center` + `px-0`

**样式策略：**
- 使用 Tailwind 的条件 class 绑定（`:class`）
- 过渡用 `transition-all duration-200 ease-in-out`
- 文字隐藏用 `opacity-0 w-0 overflow-hidden` 配合 transition

### App.vue

**布局改动：**
- 将 CustomTitleBar 从顶层移入右侧 flex-col 容器内
- SidebarNav 提升到最外层 flex row 中
- 传递 `collapsed` prop 和 `@toggle-collapse` handler

**新增状态：**
- `sidebarCollapsed: ref<boolean>` — 从 localStorage 读取初始值
- watch 变化时写入 localStorage（key: `okashi:sidebar-collapsed`）

### CustomTitleBar.vue

**无需结构性改动。** 因为它现在位于右侧 flex-col 容器内，自然只占据内容区宽度。标题居中逻辑不变。

唯一调整：应用菜单下拉的定位可能需要微调（因为 title bar 不再从窗口左边缘开始）。

## 状态管理

localStorage key: `okashi:sidebar-collapsed`
- 值: `"true"` / `"false"`
- 默认: `false`（展开态）
- 在 App.vue 中用 `ref` + `watch` 管理，不引入额外 store

## 风险与兼容

- **BottomPlayerBar**：通过 Teleport 到 body，不受布局变更影响
- **NowPlayingOverlay / QueuePanel / AnkiCardModal**：同上，Teleport 组件
- **rebuild notification**：absolute 定位，需确认 z-index 仍高于 sidebar
- **拖拽区域**：CustomTitleBar 的 `.drag` 区域仍在右侧 title bar 内，行为不变
- **搜索/播放等功能**：纯逻辑层，不涉及布局，无影响
