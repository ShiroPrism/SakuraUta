# 多平台 `.suta` 外链音源、在线歌单默认隐藏与 `make-skills` 寻源封包工作流

- **权威决策**：[ADR-0080](../../../docs/adr/0080-multi-source-suta-netease-and-online-playlist-visibility.md)
- **领域术语**：[CONTEXT.md](../../../CONTEXT.md)
- **状态**：planning（需求已收敛，待各子任务补全 `design.md` / `implement.md` 后启动实施）

## 背景与目标

围绕高质量语言学习场景，将外链音源彻底收口至 `.suta` 歌词学习包并支持「网易云 + YouTube」双平台源声明；同时将「在线歌单」收口为默认隐藏的可选功能、把「网易云账号连接」常驻设置页，并在 `make-skills` 侧移除 `[yt:]` 文本标签耦合，落地「本地网易云寻源 Skill → 外部补全 YouTube → `sakurauta-lyrics-workflow` 批量封包」闭环。

## 子任务拆解（Child Task Map）

| 子任务目录 | 归属仓库 | 交付范围 | 依赖关系 |
| --- | --- | --- | --- |
| `11-29-suta-netease-desktop` | `SakuraUta` | `.suta` 双平台（`netease` + `youtube`）解析入库、运行时偏好与跨平台回退、设置页「外链音源与在线服务」区块、在线歌单默认隐藏与检索过滤、移除独立 `.lrc` `[yt:]` 外链支持 | 契约已由 ADR-0080 锁定，可与 `make-skills` 子任务并行规划实施 |
| `11-29-make-skills-netease-sources` | `make-skills` | 全链路拒收 `[yt:]`/`[youtube:]`、新增 `--netease` 与 `--sources-file` 单曲/批量契约、新建 `sakurauta-netease-source-finder` 网易云寻源 Skill | 产出的 `.suta` 需满足 `11-29-suta-netease-desktop` 消费契约，集成验收在双端就绪后联合验证 |

## 跨仓共享契约

1. **`.suta` 顶层 `audioSources`**：
   - 支持 `"netease"` 与 `"youtube"` 键，值为非空单行字符串数组；未知平台键前向忽略。
   - 规范 URL：`youtube` 为 `https://youtu.be/<11位id>`；`netease` 为 `https://music.163.com/song?id=<数字id>`。
   - `.suta` 内嵌 `lrc` 不得包含 `[yt:]` / `[youtube:]` 标签。
2. **映射文件（`audio-sources.json`）**：
   - 极简同构 JSON：键为相对去扩展名路径（扁平目录为文件 stem），值为 `{ "netease": string[], "youtube": string[] }`。
3. **`[yt:]` 全面退场**：
   - SakuraUta App 不再将独立 `.lrc` 的 `[yt:]` / `[youtube:]` 作为外链音源入库。
   - `make-skills` 不再解析、剥离或自动转换 `[yt:]` / `[youtube:]`，输入含此类标签直接报错拒收。

## 跨子任务集成验收标准

- 使用 `sakurauta-netease-source-finder` 对本地歌词目录生成 `audio-sources.json`（含规范 `netease` 链接与 `"youtube": []`），经补充 `youtube` 链接后交由 `sakurauta-lyrics-workflow` 批量产出 `.suta`。
- 产出的 `.suta`（含双源、仅网易云、仅 YouTube、无外链四类形态）放入 SakuraUta 歌词扫描根后：
  - 无本地音频时：双源 / 单源 `.suta` 正常作为外链音源曲目入库，独立 `.lrc`（即使含旧 `[yt:]`）不入库；
  - 有本地音频时：本地音频优先播放；
  - 切换「首选外链音源」及「网易云账号连接」后，双源 `.suta` 严格按当前偏好平台取源与缓存，首选平台失败时自动回退另一平台；
  - 「显示在线歌单」默认关闭且远程曲目在搜索与词频中不可见，开启后恢复且账号会话与设置页保持一致。
