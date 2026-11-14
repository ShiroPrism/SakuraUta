/**
 * 视频舞台盒的尺寸计算（纯函数）。
 *
 * 目标（ADR-0061 决策 3）：按素材**真实宽高比**算出一个没有内部留白的盒子，
 * 而不是给舞台一个固定高度再用 `object-contain` 在盒子里补黑边。
 *
 * 约束：
 * - 盒子必须完整落在可用区域内；
 * - 高度上限保持历史的 56%（给下方字幕列表留出至少 44%）；
 * - 宽高比未知（元数据未就绪）时按 16:9 兜底，避免首帧跳变。
 */
export const DEFAULT_VIDEO_ASPECT_RATIO = 16 / 9;

/** 舞台高度上限占面板可用高度的比例（与旧实现的固定高度同值，保持字幕区可见行数不变）。 */
export const VIDEO_STAGE_MAX_HEIGHT_RATIO = 0.56;

export interface VideoStageBoxInput {
  availableWidth: number;
  availableHeight: number;
  /** `videoWidth / videoHeight`；`null` / 非正数按 16:9 处理。 */
  aspectRatio: number | null;
  maxHeightRatio?: number;
}

export interface VideoStageBox {
  width: number;
  height: number;
}

export function computeVideoStageBox(input: VideoStageBoxInput): VideoStageBox {
  const ratio =
    input.aspectRatio !== null && Number.isFinite(input.aspectRatio) && input.aspectRatio > 0
      ? input.aspectRatio
      : DEFAULT_VIDEO_ASPECT_RATIO;
  const availableWidth = Number.isFinite(input.availableWidth) ? Math.max(0, input.availableWidth) : 0;
  const availableHeight = Number.isFinite(input.availableHeight) ? Math.max(0, input.availableHeight) : 0;
  const maxHeightRatio =
    Number.isFinite(input.maxHeightRatio) && (input.maxHeightRatio ?? 0) > 0
      ? (input.maxHeightRatio as number)
      : VIDEO_STAGE_MAX_HEIGHT_RATIO;

  // 先按"宽度吃满"算高度；超高就把高度压到上限、宽度按比例收窄（竖屏视频会得到一个窄盒子）。
  let width = availableWidth;
  let height = ratio > 0 ? width / ratio : 0;
  const maxHeight = availableHeight * maxHeightRatio;
  if (height > maxHeight) {
    height = maxHeight;
    width = height * ratio;
  }

  return { width: Math.max(0, Math.round(width)), height: Math.max(0, Math.round(height)) };
}
