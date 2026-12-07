# ADR-0085 — Windows 打包态便携工作区与空扫描根契约

- 状态：已接受（2026-12-07）
- 相关：[ADR-0038](./0038-architecture-convergence.md)、[ADR-0047](./0047-product-identity-and-versioning.md)、[ADR-0068](./0068-library-save-incremental-index.md)

## 背景

此前 Windows 打包版把 Electron `userData` 和 `OKASHI_APP_ROOT` 放在系统盘 `AppData\Roaming\SakuraUta`，同时强制预建 `<workspace>/data/library` 并在前后端校验中禁止 `audioDirs` / `lyricsDirs` 为空、禁止歌词目录无 `.lrc`/`.suta` 文件。这导致三类问题：

1. 软件向 C 盘用户目录大量写入词典、数据库与音视频缓存，与零系统盘污染目标相悖；
2. 用户首次启动看到一个不属于自己曲库的默认 `data/library` 路径；
3. 纯外链 `.suta` 用户（无需本地音频目录）或纯视频学习用户无法将 `audioDirs` / `lyricsDirs` 留空保存，也无法先配置空目录再放文件。

## 决策

1. **Windows 打包态全部落盘在安装/解压目录**：
   - 当 `app.isPackaged && process.platform === 'win32'`（且未设置测试隔离变量 `OKASHI_TEST_USER_DATA_DIR`）时，以 `path.dirname(process.execPath)` 作为工作区根目录：`<installDir>/data/` 存放业务工作区（`settings.json`、索引库、词典、缓存），`<installDir>/user-data/` 作为 Electron `userData`。
   - 启动阶段在请求单实例锁与初始化服务前同步校验 `<installDir>/data` 与 `<installDir>/user-data` 可写性；若用户将程序安装到不可写路径（如 `Program Files`），直接弹窗提示更换可写目录并退出，绝不静默回退到 C 盘 `AppData`。
   - 开发态（`SakuraUta-dev` + 仓库根 `data/`）与 macOS 打包态（`.app` 只读与 Gatekeeper 约束）保持各自既有行为；旧版 `AppData\Roaming\SakuraUta` 数据按零历史兼容基线不自动迁移。
2. **NSIS + 免安装便携 ZIP 双分发**：
   - 同时构建 `nsis` 安装包与免安装 `zip` 便携包。
   - NSIS 通过 `apps/desktop/build/installer.nsh` 在非升级安装时优先选用非系统盘（存在 `D:`/`E:`/`F:` 时默认 `<Drive>:\SakuraUta`），升级保留 `data/` 与 `user-data/`，卸载弹窗询问用户是否删除上述数据目录（默认保留）。
3. **四类扫描根统一允许空态并移除默认 `data/library`**：
   - `resolveWorkspacePaths` 不再回填 `DEFAULT_AUDIO_DIR`（`audioDirs` 缺省为 `[]`），`ensurePackagedWorkspace` 不再创建 `data/library`。
   - `audioDirs`、`lyricsDirs`、`videoDirs`、`subtitleDirs` 前后端与 `SqliteIndexer` 一律允许空列表及空目录，仅对已配置路径校验绝对路径与磁盘可访问性。
   - 保留 `lyricsDirs` 为空且 `audioDirs` 非空时自动回落到 `audioDirs` 的便利语义；`audioDirs` 为空且 `lyricsDirs` 非空时正常扫描外链 `.suta`。
