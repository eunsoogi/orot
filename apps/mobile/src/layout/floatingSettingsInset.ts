import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type RefObject,
} from 'react';
import type { HostInstance, LayoutChangeEvent } from 'react-native';

type MeasureTitle = (title: HostInstance) => (() => void) | undefined;
export type FloatingSettingsLayout = {
  readonly inset: number;
  /** Gear lower edge plus its gap, relative to the routed content origin. */
  readonly clearBelow?: number;
  readonly measureTitle?: MeasureTitle;
};
export const FloatingSettingsInsetContext = createContext<
  number | FloatingSettingsLayout
>(0);

export function useFloatingSettingsLayout(): FloatingSettingsLayout {
  const value = useContext(FloatingSettingsInsetContext);
  return typeof value === 'number' ? { inset: value } : value;
}

export function useFloatingSettingsInset() {
  return useFloatingSettingsLayout().inset;
}

/** Only a visible shared title reports its rendered bounds. A 1pt VoiceOver-only
 * heading (such as Overview) must never position a visible control. */
export function useReportFloatingSettingsTitle(
  ref: RefObject<HostInstance | null>,
) {
  const value = useContext(FloatingSettingsInsetContext);
  const measure = typeof value === 'number' ? undefined : value.measureTitle;
  const painted = useRef(false);
  const retire = useRef<(() => void) | undefined>(undefined);
  useLayoutEffect(() => {
    if (painted.current && ref.current) retire.current = measure?.(ref.current);
    return () => {
      retire.current?.();
      retire.current = undefined;
    };
  }, [measure, ref]);
  return measure
    ? ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
        painted.current = layout.width > 1 && layout.height > 1;
        retire.current?.();
        retire.current =
          painted.current && ref.current ? measure(ref.current) : undefined;
      }
    : undefined;
}
