export interface ImageDimensions {
  width: number;
  height: number;
}

/**
 * 按原图宽高比紧贴计算预览框像素尺寸（上限 90vw × 90vh），
 * 避免固定 90vw×80vh 导致空白留边被 img 元素吞掉而无法单击退出或误触发双击重置。
 */
export function computePreviewImageBox(
  naturalWidth: number,
  naturalHeight: number,
  viewportWidth: number,
  viewportHeight: number,
): ImageDimensions | null {
  if (
    !Number.isFinite(naturalWidth) ||
    !Number.isFinite(naturalHeight) ||
    !Number.isFinite(viewportWidth) ||
    !Number.isFinite(viewportHeight) ||
    naturalWidth <= 0 ||
    naturalHeight <= 0 ||
    viewportWidth <= 0 ||
    viewportHeight <= 0
  ) {
    return null;
  }

  const maxWidth = viewportWidth * 0.9;
  const maxHeight = viewportHeight * 0.9;
  const fitScale = Math.min(maxWidth / naturalWidth, maxHeight / naturalHeight);
  return {
    width: Math.max(1, Math.round(naturalWidth * fitScale)),
    height: Math.max(1, Math.round(naturalHeight * fitScale)),
  };
}
