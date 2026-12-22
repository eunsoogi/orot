import { useRef, useState } from 'react';

type Size = { readonly width: number; readonly height: number };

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

  /** Returns whether the tile's layout differs from the last report. */
  const record = (key: string, { width, height }: Size): boolean => {
    // Keep the most recent actual layout even in one column. A later return to
    // the old wide width must not revive measurements from before this compact
    // layout.
    const previous = measured.current[key];
    if (previous?.width === width && previous?.height === height) return false;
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
