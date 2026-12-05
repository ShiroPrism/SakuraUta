# Verification Report

| 检查项 | 结果 | 证据 |
| --- | --- | --- |
| `pnpm check` | PASS | lint、格式、10/11 workspace typecheck、架构 14/14、图标与 AGENTS 预算均通过 |
| `pnpm test` | PASS | 10 个含测试 workspace 共 1,497 项通过，0 失败 |
| `pnpm check:renderer` | PASS | 766 项通过，0 失败 |
| `pnpm check:lyrics-grammar` | PASS | 18 项通过；外部 generator 未提供时使用 committed golden |
| `pnpm check:app-shell` | PASS | 5/5 静态绑定通过 |
| `pnpm --filter @okashi/desktop build` | PASS | main、preload、renderer 均构建成功 |
| `pnpm package:desktop` | PASS | 生成 `SakuraUta-0.94.0-setup-x64.exe` |
| `pnpm check:packaged-desktop` | PASS | packaged API 0.94.0 启动成功，资源与隐私白名单通过 |
| dev Electron CDP | PASS | 隔离临时曲库初始 130 项、重启 51 项；三语、开关、热更新、播放位置、原始 API 与文件哈希均通过 |
| 原生文件对话框 | PASS | 三语各 2 个对话框标题逐字匹配，共 6/6 |
| packaged Electron CDP | PASS | 130 项通过，```expectedRuntime = packaged```；离线 LRC/SUTA 转换与资源加载生效 |

测试使用临时合成 WAV、LRC 和现有 SUTA V4 fixture。真实音乐目录、真实用户配置与真实媒体文件均未修改。OpenCC 仅用 `cn → twp` 做显示投影，无法可靠识别的自由纯汉字文本按保守策略保留原文。
