# 技术设计：设计系统克制化（子任务 A）

## 边界

- 只改渲染进程视觉层：`apps/desktop/src/renderer` + 根 `DESIGN.md` + `docs/adr/0012`（已写）。
- 明确不碰：`PlayerControls.vue`、`BottomPlayerBar.vue`（子任务 B 全权）；队列相关（子任务 C）；`packages/*`、IPC、preload。

## 新 Token 体系

命名沿用 `--ok-` 前缀。比值为设计目标值（sRGB 相对亮度公式），实现后必须在渲染进程内实测并回填 DESIGN.md；不达标的微调色值直到达标。

### Dark（默认）

| Token | 值 | 用途 | 目标对比 |
|-------|-----|------|----------|
| `--ok-base` | `#0e0c16` | 页面底色（平面，无渐变） | — |
| `--ok-surface-1` | `#171423` | 面板、侧栏外壳 | — |
| `--ok-surface-2` | `#1e1a2e` | 卡片、输入底、浮层 | — |
| `--ok-surface-3` | `#262138` | hover/raised、激活底 | — |
| `--ok-border` | `rgba(235,231,246,0.10)` | 常规边框 | — |
| `--ok-divider` | `rgba(235,231,246,0.06)` | 分隔线 | — |
| `--ok-text-primary` | `#f1eef8` | 主文本 | ≥15:1 @base |
| `--ok-text-secondary` | `#b6b0c6` | 辅助文本 | ≥7:1 @surface-1 |
| `--ok-text-muted` | `#8d87a0` | 次弱文本、时间戳 | ≥4.5:1 @surface-1 |
| `--ok-accent` | `#655cae` | 强调填充（按钮、滑杆填充） | — |
| `--ok-on-accent` | `#ffffff` | 强调填充上的文字/图标 | ≥5.5:1 @accent |
| `--ok-accent-hover` | `#766dbd` | 强调填充 hover | — |
| `--ok-accent-text` | `#a9a1dd` | 强调文字、链接、当前歌词、进度填充 | ≥7:1 @base |
| `--ok-accent-wash` | `rgba(169,161,221,0.12)` | 选中/激活背景洗层 | — |
| `--ok-cta` | `#f1eef8` | 主操作填充（播放键、搜索按钮） | — |
| `--ok-on-cta` | `#171423` | CTA 上的图标/文字 | ≥14:1 |
| `--ok-danger` | `#d96a73` | 破坏性操作 | ≥4.5:1 @base |

### Light（覆盖）

| Token | 值 | 目标对比 |
|-------|-----|----------|
| `--ok-base` | `#faf9fc` | — |
| `--ok-surface-1` | `#ffffff` | — |
| `--ok-surface-2` | `#f3f1f8` | — |
| `--ok-surface-3` | `#e9e6f2` | — |
| `--ok-border` | `rgba(23,20,38,0.10)` | — |
| `--ok-text-primary` | `#1d1930` | ≥14:1 |
| `--ok-text-secondary` | `#55506a` | ≥7:1 |
| `--ok-text-muted` | `#6f6a85` | ≥4.5:1 |
| `--ok-accent` / `--ok-accent-text` | `#564d99` | 白字填充 ≥7:1；白底文字 ≥7:1 |
| `--ok-accent-wash` | `rgba(86,77,153,0.08)` | — |
| `--ok-cta` / `--ok-on-cta` | `#1d1930` / `#ffffff` | 亮色模式 CTA 反转为深底白字 |
| `--ok-danger` | `#c0392b` 级深红 | ≥4.5:1 @白 |

### 旧 Token 映射

| 旧 | 新 | 说明 |
|----|----|------|
| `--colorCurewink` | `--ok-accent-text` / `--ok-accent` | 精度、焦点语义保留 |
| `--colorCureidol` | `--ok-cta`（主操作）| 能量感改为高对比中性 |
| `--colorCurekyunkyun` | `--ok-accent-wash` / `--ok-accent-text` | 选中与余韵并入强调色 |
| `--ok-shell` | `--ok-surface-1` | |
| `--ok-shell-strong`（渐变） | `--ok-surface-1` 或 `--ok-surface-2` | 按消费者逐个定 |
| `--ok-paper` / `--ok-paper-text` | `--ok-surface-2` + `--ok-text-primary` | 「纸面」概念取消，统一到表面阶梯 |
| `--ok-text-primary/secondary/muted` | 同名新值 | 语义不变、值重建 |
| `--ok-overlay` | 保留 | 封面背景模式的遮罩，非装饰 |

## 改动面

1. **App.vue**
   - 全局 style 的暗/亮 token 块按上表重写；`body` 底色换 `--ok-base`。
   - `DARK_BACKGROUND` / `LIGHT_BACKGROUND`：删除三向 radial 光斑与斜向渐变底，返回 `none`（背景交给 `--ok-base`）；`album-cover` 分支不动（保留 `backgroundLayerStyle` 的 blur/scale 与 overlay）。
   - 模板中引用旧变量的内联样式随迁。
2. **壳层消费者**（`--ok-shell-strong` → 平面）：`CustomTitleBar.vue`、`NowPlayingOverlay.vue`、`SongListPanel.vue`、`views/SearchView.vue`、`views/WordStatsView.vue` —— 换 `--ok-surface-*` + 1px `--ok-border`。
3. **SidebarNav.vue**：Logo 渐变块 → `--ok-accent` 单色块（白字图标）。
4. **AnkiCardModal.vue**：发送按钮渐变 → `--ok-accent` 填充 + `--ok-on-accent`。
5. **TokenizationPanel.vue**：头卡三段渐变、词条卡片渐变 → `--ok-surface-2` + border；词条强调用 `--ok-accent-wash`。
6. **全局清扫**：其余引用 `--colorCure*` 的样式位点（如 `PlaylistListView`、`SearchInputHistoryPanel`、`SettingsPanel` 的强调按钮）迁移到新 token：主操作用 `--ok-cta`，信息强调用 `--ok-accent`。
7. **DESIGN.md**：按新体系全文重写，包含：主题与氛围（克制版）、双模式 token 表、间距 8px 网格、圆角三档、动效三档、组件规范（按钮/输入/浮层/歌词/播放栏留白给 B 补）、对比度实测表、Do/Don't、术语表。

## 动效 Token（写入 DESIGN.md，供 B/C 消费）

- `--ok-motion-quick: 120ms`（hover、按压）
- `--ok-motion-base: 200ms`（状态切换、toggle、popover 开合）
- `--ok-motion-slow: 320ms`（面板滑入滑出）
- `--ok-ease: cubic-bezier(0.32, 0.72, 0, 1)`；`prefers-reduced-motion` 时全部降为 0.01ms。

## 验证方式

- 对比度实测：在渲染进程用 `browser_evaluate` 注入 WCAG 相对亮度公式脚本，对主要组合计算比值，回填 DESIGN.md。
- 渐变残留：grep 验收（见 prd 验收标准）。
- 视觉：playwright-electron 截图（暗/亮各一张），注意窗口需先 `Target.activateTarget`，截图加 `animations: 'disabled'`。

## 回滚

纯样式变更，git revert 对应提交即可；无数据、无接口变化。
