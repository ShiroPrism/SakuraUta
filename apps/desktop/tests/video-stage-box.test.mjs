/**
 * 视频舞台盒（真实宽高比、零内部留白）与单元素舞台插槽的离线契约。
 *
 * 判别性要求：
 * - 旧实现给舞台固定 56% 高度再用 object-contain 填，盒子内部会留黑边；
 * - 新实现按素材比例算盒子：竖屏收窄宽度、超宽收矮高度，并保持 56% 上限。
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import test from 'node:test';
import { fileURLToPath } from 'node:url';
import {
  computeVideoStageBox,
  DEFAULT_VIDEO_ASPECT_RATIO,
  VIDEO_STAGE_MAX_HEIGHT_RATIO
} from '../src/renderer/utils/videoStageBox.ts';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const RENDERER = path.join(HERE, '..', 'src', 'renderer');
const read = (relativePath) => readFile(path.join(RENDERER, relativePath), 'utf8');

test('16:9 素材在 800×600 面板里：高度压到 56%，宽度按比例收窄（盒子内零留白）', () => {
  const box = computeVideoStageBox({ availableWidth: 800, availableHeight: 600, aspectRatio: 16 / 9 });
  const maxHeight = 600 * VIDEO_STAGE_MAX_HEIGHT_RATIO;

  assert.equal(box.height, Math.round(maxHeight));
  assert.equal(box.width, Math.round(maxHeight * (16 / 9)));
  assert.ok(box.width <= 800);
  // 盒子自身的宽高比 = 素材比例：盒子内部不需要 object-contain 补边。
  assert.ok(Math.abs(box.width / box.height - 16 / 9) < 0.01);
});

test('竖屏素材：宽度按 56% 高度反算，不再把画面塞进一条宽而空的黑盒', () => {
  const box = computeVideoStageBox({ availableWidth: 800, availableHeight: 600, aspectRatio: 9 / 16 });

  assert.equal(box.height, 336);
  assert.equal(box.width, 189);
  assert.ok(box.width < 800, '竖屏盒子的宽度必须收窄');
});

test('超宽素材：宽高都不越界，高度小于 56% 上限（把更多空间留给字幕）', () => {
  const box = computeVideoStageBox({ availableWidth: 800, availableHeight: 600, aspectRatio: 3 });

  assert.equal(box.width, 800);
  assert.equal(box.height, 267);
  assert.ok(box.height < 336);
});

test('宽高比未知 / 脏值按 16:9 兜底；可用尺寸为 0 时返回 0 盒', () => {
  assert.equal(computeVideoStageBox({ availableWidth: 800, availableHeight: 600, aspectRatio: null }).width, 597);
  assert.equal(computeVideoStageBox({ availableWidth: 800, availableHeight: 600, aspectRatio: Number.NaN }).width, 597);
  assert.equal(computeVideoStageBox({ availableWidth: 800, availableHeight: 600, aspectRatio: -1 }).width, 597);
  assert.deepEqual(computeVideoStageBox({ availableWidth: 0, availableHeight: 0, aspectRatio: 16 / 9 }), {
    width: 0,
    height: 0
  });
  assert.equal(DEFAULT_VIDEO_ASPECT_RATIO, 16 / 9);
});

test('播放器只创建一个 <video>：宿主注册舞台插槽，不再各自 attach/detach 元素', async () => {
  const source = await read('composables/useVideoPlayer.ts');

  assert.match(source, /let videoElement: HTMLVideoElement \| null = null;/);
  assert.match(source, /document\.createElement\('video'\)/);
  assert.match(source, /registerVideoStage/);
  assert.match(source, /host\.appendChild\(element\)/);
  assert.doesNotMatch(source, /attachVideoElement|detachVideoElement/);
  // 试听不接管当前媒体：用 silenceOtherPlayback（保留音频身份），而不是 stopOtherPlayback。
  assert.match(source, /silenceOtherPlayback/);
  assert.match(source, /const endPreview = async/);
});

test('视频面板只提供舞台插槽：不渲染 <video>、没有占位与「在此播放」', async () => {
  const source = await read('components/VideoPlaybackPanel.vue');

  assert.doesNotMatch(source, /^\s*<video[\s>]/m, '面板组件不得再渲染 <video>（全应用只有一份）');
  assert.doesNotMatch(source, /video-take-over|video-stage-placeholder|在此播放/);
  assert.doesNotMatch(source, /h-\[56%\]/, '舞台高度不再写死 56%');
  assert.match(source, /registerVideoStage/);
  assert.match(source, /aspectRatio/);
  assert.match(source, /computeVideoStageBox/);
});

test('同源起播 / 恢复全局源也要补全局时长（不再发 loadedmetadata）', async () => {
  const source = await read('composables/useVideoPlayer.ts');

  assert.match(source, /const captureLoadedMetadata = \(element: HTMLVideoElement\): void =>/);
  // 元数据事件照常走一次
  assert.match(
    source,
    /const handleElementLoadedMetadata = \(event: Event\): void => \{\s*const element = event\.currentTarget as HTMLVideoElement;\s*captureLoadedMetadata\(element\);/
  );
  // 同源起播：等元数据成功后、seek 之前补一次（试听 → 入队播放的常见路径）
  assert.match(source, /captureLoadedMetadata\(element\);\s*element\.currentTime = targetTime;/);
  // 恢复被挂起的全局源：两条分支（已就绪 / 等元数据）都补
  assert.match(source, /captureLoadedMetadata\(element\);\s*element\.currentTime = saved\.time;/);
  // 试听期间不得覆盖全局时长
  assert.match(source, /if \(!isPreviewing\.value\) \{\s*videoDuration\.value = durationSec;/);
});

test('两个宿主用优先级接线：全屏面板 2 > 搜索页 1，搜索页的定位走试听时间轴', async () => {
  const [app, projection, bindings] = await Promise.all([
    read('App.vue'),
    read('composables/usePlaybackDisplayProjection.ts'),
    read('composables/useViewBindings.ts')
  ]);

  assert.match(projection, /stagePriority: 2/);
  assert.match(bindings, /stagePriority: 1/);
  assert.match(bindings, /seekVideo: video\.seekPreview/);
  assert.match(bindings, /registerVideoStage: video\.registerVideoStage/);
  // 打开面板 / 离开搜索页 = 结束局部试听
  assert.match(app, /void video\.endPreview\(\)/);
});
