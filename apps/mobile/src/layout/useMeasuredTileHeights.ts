import { useRef, useState } from 'react';
import { PixelRatio } from 'react-native';

type Size = { readonly width: number; readonly height: number };

/** Yoga snaps each edge to a physical pixel, so the same tile can report a size
 * one pixel larger or smaller when only its position changed. */
const samePixelSize = (a: number, b: number) =>
  Math.abs(a - b) <= 1 / PixelRatio.get() + 0.01;

/** Remember each keyed tile's latest natural height. A height is usable only
 * at the width it was measured with, so reflowed content is measured again. */
export function useMeasuredTileHeights(cardWidth: number | '100%' | undefined) {
  const [sizes, setSizes] = useState<
    Readonly<Record<string, Size | undefined>>
  >({});
  const measured = useRef(sizes);

  const heightOf = (key: string): number | undefined => {
    const size = sizes[key];
    // Yoga's reported width can be rounded to a physical pixel.
    return size &&
      typeof cardWidth === 'number' &&
      Math.abs(size.width - cardWidth) < 1
      ? size.height
      : undefined;
  };

  /** Returns whether the tile really changed size since the last report. */
  const record = (key: string, { width, height }: Size): boolean => {
    // Keep the most recent actual layout even in one column. A later return to
    // the old wide width must not revive measurements from before this compact
    // layout.
    const previous = measured.current[key];
    if (
      previous &&
      samePixelSize(previous.width, width) &&
      samePixelSize(previous.height, height)
    )
      return false;
    const next = {
      ...measured.current,
      [key]: height > 0 && width > 0 ? { width, height } : undefined,
    };
    measured.current = next;
    setSizes(next);
    return true;
  };

  return { heightOf, record };
}
