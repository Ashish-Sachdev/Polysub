export function pickTarget(candidates) {
  let video = null;
  let iframe = null;
  for (const candidate of candidates) {
    if (!candidate.visible) continue;
    const { width, height } = candidate.rect;
    const area = width * height;
    if (candidate.kind === 'video') {
      if (area > 0 && (!video || area > video.width * video.height)) video = candidate.rect;
    } else if (candidate.kind === 'iframe') {
      if (width >= 200 && height >= 150 && (!iframe || area > iframe.width * iframe.height)) iframe = candidate.rect;
    }
  }
  return video ?? iframe;
}

export function avoidRect(position, captionRect, viewport) {
  if (!captionRect || captionRect.height <= 0) return position;
  return { ...position, bottom: Math.max(position.bottom, Math.round(viewport.height - captionRect.top + 8)) };
}

export function overlayPosition(rect, viewport) {
  if (rect === null) {
    return {
      left: Math.round(viewport.width / 2),
      bottom: Math.round(viewport.height * 0.08),
      maxWidth: Math.round(viewport.width * 0.9)
    };
  }
  const visibleBottom = Math.min(rect.top + rect.height, viewport.height);
  return {
    left: Math.round(rect.left + rect.width / 2),
    bottom: Math.round(viewport.height - visibleBottom + rect.height * 0.08),
    maxWidth: Math.round(rect.width * 0.9)
  };
}
