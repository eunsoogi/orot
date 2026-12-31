import { useLayoutEffect, useRef, type RefObject } from 'react';
import type { HostInstance } from 'react-native';

type Size = { readonly width: number; readonly height: number };

/** Tell the laid out size of a host before the frame is drawn. `onLayout` comes
 * a frame or more later, so a part that depends on its own width would first be
 * drawn without it. Keep `onLayout` for the changes React does not see. */
export function useLaidOutSize(
  onSize: (size: Size) => void,
  host?: RefObject<HostInstance | null>,
) {
  const own = useRef<HostInstance>(null);
  const measured = host ?? own;
  useLayoutEffect(() => {
    measured.current?.measure((_x, _y, width, height) => {
      if (width > 0 && height > 0) onSize({ width, height });
    });
  });
  return own;
}
