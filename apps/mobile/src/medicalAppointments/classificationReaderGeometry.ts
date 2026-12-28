/** The centered route stays unchanged. A measured expanded reader moves the
 * action above its content only when that layout cannot contain one full line.
 * A truly short window owns the resulting scroll extent instead of hiding text. */
export function fitClassificationReaderGeometry(
  preferred: { size: number; centerOffset: number; captionTop: number },
  width: number,
  height: number,
  footerHeight: number,
  lineHeight: number,
  expanded: boolean,
) {
  const available = Math.max(0, height - preferred.captionTop - footerHeight);
  if (!expanded || lineHeight <= available)
    return { ...preferred, available, contentHeight: height };

  const gap = preferred.captionTop - preferred.centerOffset - preferred.size;
  const minimumTarget = Math.min(width, 44);
  const size = Math.max(
    minimumTarget,
    Math.min(preferred.size, height - footerHeight - lineHeight - gap),
  );
  const captionTop = size + gap;
  const contentHeight = Math.max(
    height,
    captionTop + footerHeight + lineHeight,
  );
  return {
    size,
    centerOffset: 0,
    captionTop,
    // The content owner grows to the actual measured line, including in a
    // window shorter than the action, footer and line combined.
    available: Math.max(lineHeight, contentHeight - captionTop - footerHeight),
    contentHeight,
  };
}
