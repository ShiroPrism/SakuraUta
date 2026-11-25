# ADR-0076: 应用图标资产流水线

- **Status:** Accepted
- **Date:** 2026-11-25
- **Related:** ADR-0006（electron-vite）、ADR-0047（产品身份与版本）、ADR-0074（本地门禁）

## Context

桌面端已经能生成 NSIS 安装包，但没有应用图标：Windows 可执行文件、安装器、卸载器与 macOS 包都缺少品牌资产。原始素材是一张 2048×2048 的白底 JPEG，音符主体带金色外轮廓、内部白色描边与粉色格纹；背景是近白色，且存在 JPEG 噪点与轻微投影。

图标不能直接把 JPEG 缩成 `.ico`：白底会变成深色任务栏上的一圈毛边，细密格纹在 16/24/32px 会塌成脏灰噪点，`.icns` 也需要按 Apple 的尺寸类型正确封装。另一个陷阱是 electron-builder 的 `signAndEditExecutable: false` 会同时跳过代码签名与可执行文件资源编辑，结果安装包仍然使用 Electron 默认图标。

## Decision

### 1. 源资产与输出位置

- 规范源：`apps/desktop/build/source/logo_master.svg`（原生矢量品牌主标，不依赖位图追踪；脚本保留 `--source` 位图去底与 VTracer 兜底能力）。
- 打包资源：`apps/desktop/build/` 下的 `icon.svg`、`icon_master_1024.png`、`icon.ico`、`icon.icns`、`icon.png`。
- 逐尺寸检查件：`apps/desktop/build/icons/icon_<size>.png`。
- 界面内品牌标记：`apps/desktop/src/renderer/assets/app-logo.png`，由同一矢量母版的 128px 渲染派生，供侧边栏顶部使用。
- 可选本地预览图（`--preview`）只作肉眼质检，不进入安装包或版本库。
- 生成脚本：`scripts/build-app-icons.py`；依赖锁定在 `scripts/requirements-icons.txt`。二进制输出随源码保存，打包 / CI 不需要 Python 工具链。

### 2. 1024 母版

- 由 `logo_master.svg` 直接以 `resvg_py` 渲染并居中归一化至有效主体长边 **820px**（1024×1024 RGBA），四角必须透明，安全边距至少 90px。
- 若使用 `--source` 传入白底位图，则回落到边缘洪泛去底（阈值 `20`）、1px 内缩去白边与边缘 bleed 流程。

### 3. SVG 与位图的分工

- `icon.svg` 是直接维护的**原生矢量**，保持 `viewBox="0 0 1024 1024"`，不允许内嵌 `<image>` 位图。
- `icon_master_1024.png` 是像素保真母版；ICNS 由母版派生，ICO（16–256）与 `app-logo.png` 由 `icon.svg` 按 94% 任务栏占空比超采样渲染派生。
- SVG 是发布用矢量源，不是“把 PNG 套进 SVG”的伪矢量。

### 4. 小尺寸图标层

- ICO 固定包含 `16/24/32/48/64/128/256` 七层。
- ICNS 使用完整现代尺寸树：`icp4`(16)、`icp5`(32)、`icp6`(48)、`ic07`(128)、`ic08`(256)、`ic09`(512)、`ic10`(1024)、`ic11`(32 / 16@2x)、`ic12`(64 / 32@2x)、`ic13`(256 / 128@2x)、`ic14`(512 / 256@2x)。
- 16/24/32 从 SVG 以 8× 超采样渲染，仅对高方差格纹区域做局部平滑，补约 0.25px 金色外缘并提升色彩 / 轮廓对比；48px 以上保留完整矢量细节。小尺寸不靠直接缩小位图，避免摩尔纹与灰噪。

### 5. 打包接线

- electron-builder 的 `buildResources` 固定为 `build`；`win.icon = icon.ico`，`mac.icon = icon.icns`。
- Windows 使用 `signExecutable: false`，而不是 `signAndEditExecutable: false`：前者只跳过代码签名，仍会写入 exe 图标与版本资源；后者会连资源编辑一起跳过。
- 开发态 `BrowserWindow.icon` 读取 `build/icon.ico`（Windows）或 `build/icon.png`（其他平台），只在 `ELECTRON_RENDERER_URL` 存在时设置；打包态继续使用 exe 资源图标。修改主进程后必须重启 `pnpm dev:desktop` 才能看到变化。
- 侧边栏顶部使用 `app-logo.png`，不再使用 Lucide `Music` 占位；界面品牌标记与打包图标由同一脚本生成，避免手工复制漂移。
- 本轮不声称 Linux 发布目标；`icon.png` 512 作为 Linux / 通用兜底资产保留。

### 6. 门禁

- `pnpm build:icons` 重新生成全部资产。
- `pnpm check:app-icons` 直接解析 PNG alpha、有效 bbox、外缘白边比例、ICO 各层与 ICNS 尺寸树；不依赖 Python。
- 图标资产变更纳入 `pnpm check`。

## Alternatives considered

| 备选 | 否决理由 |
| --- | --- |
| rembg / ML 抠图 | 本图背景是均匀近白色，洪泛 + 边缘 bleed 已足够；ML 模型引入下载与不可复现依赖 |
| `icon.svg` 内嵌 1024 PNG | 文件虽叫 SVG，但不可缩放，等于放弃矢量价值 |
| 16/24/32 直接高质量降采样 | 格纹在极小尺寸产生摩尔纹；无法保证暗色任务栏下的轮廓对比 |
| 所有尺寸统一扁平化 | 48px 以上能容纳完整格纹与白色内描边，过早简化会丢品牌细节 |
| macOS 额外套圆角底板 | 用户明确要求透明母版；当前无 macOS 实机验证，不引入平台专属视觉分叉 |
| 保持 `signAndEditExecutable: false` | electron-builder 会跳过 exe 图标与元数据，安装包仍显示 Electron 默认图标 |

## Consequences

- 以后的品牌图或源图变更必须同时重跑 `build:icons` 与 `check:app-icons`，否则二进制资产与源图会漂移。
- 16/24/32 是有意的简化层：内部白色描边与格纹不会逐像素保留，换来小尺寸下的轮廓可读性。
- Windows 资源编辑会使用 electron-builder 的 winCodeSign 工具，但不会进行 Authenticode 签名；公开分发仍需要单独的签名与时间戳配置。
- 若未来拿到手工绘制的品牌矢量源，应替换 `icon.svg` 的追踪结果；ADR 的 820px 母版与平台封装规则仍适用。

## Revisit conditions

- 需要 Linux 正式发布时，补充 Linux 目标与多尺寸图标目录，而不是只依赖单个 `icon.png`。
- 需要 macOS 签名、公证或圆角底板时，在 macOS runner 上重新评估 ICNS 视觉与打包验证。
- 品牌源图出现新版本时，先更新 `logo_raw.png`，再评估 SVG 追踪与 16/24/32 简化层是否仍适用。
