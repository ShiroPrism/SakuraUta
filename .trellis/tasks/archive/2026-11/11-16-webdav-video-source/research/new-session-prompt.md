# 新会话启动 Prompt

下面是建议复制到新会话的文本；任务目录已固定。

```text
读取并继续 Trellis 任务：.trellis/tasks/11-16-webdav-video-source

先运行：
python ./.trellis/scripts/task.py current --source
python ./.trellis/scripts/get_context.py --mode phase --step 1.4

然后按顺序读：
- .trellis/tasks/11-16-webdav-video-source/prd.md
- .trellis/tasks/11-16-webdav-video-source/design.md
- .trellis/tasks/11-16-webdav-video-source/implement.md
- .trellis/tasks/11-16-webdav-video-source/research/webdav-preflight.md

任务目标：实现 Phase 1 的原生 WebDAV 视频源：只读、视频优先，支持应用内目录浏览、远端扫描/索引、字幕缓存和 Main 进程 Range 代理播放，不依赖 RaiDrive。不要扩展到远程音频/歌词、上传、自动轮询、转码或完整视频目录。

先复核三份计划，确认 schema/身份方案和 Phase 0 protocol spike；按 Trellis 流程在评审通过后执行 task.py start。编码前运行 trellis-before-dev，编码后用 trellis-check/项目验证。用 fixture WebDAV 测试，不要读 Y: 或下载整集视频。未经用户要求不要 commit。
```
