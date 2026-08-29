# 子任务C：歌曲列表与播放栏品牌色落位

- 父任务：`08-28-ui-brand-color-system`（技术细节见父任务 `design.md`）
- 依赖：`08-28-color-system-tokens`（A）完成；建议先 B

## Goal

歌曲列表、播放队列、底部播放栏完成品牌色落位：播放键与进度条是品牌色最重要的使用场景；当前播放行可一眼识别但不整行染粉。

## Requirements

1. SongListPanel：当前播放行标题/指示用 `brand-text`；行悬停 `surface-3`；选中 `brand-subtle`；复核 `opacity-40/50` 降视点可读性。
2. QueuePanel：当前曲目与列表同步的品牌标识规则。
3. BottomPlayerBar / PlayerControls：播放主键 = `brand` 圆形填充 + 白图标（hover→`brand-hover`、active→`brand-active`、focus 品牌环、disabled 中性）；进度条填充 `brand`，轨道/缓冲中性；音量/倍速控件对齐。
4. NowPlayingOverlay / AlbumCoverView：封面遮罩使用新 `--ok-overlay`。
5. 播放栏为视觉锚点但克制：除播放键、进度填充与当前信息外保持中性。

## Acceptance Criteria

- [ ] 播放全流程回归：点击播放/暂停、上下曲、拖动进度、音量、倍速，均无样式破损
- [ ] 歌词联动回归：右键菜单不误关闭、偏移 ±0.5s 累加、切歌归零、翻译/罗马音互斥、罗马音空格分段
- [ ] CDP 截图：播放栏（播放中/暂停/悬停/聚焦）、列表当前行、队列当前曲目
- [ ] 构建通过；无新增硬编码色值
