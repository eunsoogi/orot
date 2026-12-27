import {
  createContext,
  useContext,
  useLayoutEffect,
  useRef,
  type RefObject,
} from 'react';
import type { HostInstance, LayoutChangeEvent } from 'react-native';
import type { TopActionTitle } from './floatingTopActionGeometry';

/** The scroll view of a title, to read where the title rests before scrolling. */
export type TitleScrollOrigin = {
  readonly scroll: () => HostInstance | null | undefined;
  readonly content: () => HostInstance | null | undefined;
};
export type MeasureTitle = (
  title: HostInstance,
  origin?: TitleScrollOrigin,
) => (() => void) | undefined;
export type FloatingSettingsLayout = {
  /** Room that Settings alone takes from the trailing edge of the screen. */
  readonly inset: number;
  /** How the title shares the line with the buttons of the page, if any. */
  readonly title?: TopActionTitle;
  /** Where content without a title starts below the buttons of a modal. */
  readonly contentTop?: number;
  /** Gear lower edge plus its gap, relative to the routed content origin. */
  readonly clearBelow?: number;
  readonly measureTitle?: MeasureTitle;
};
export const FloatingSettingsInsetContext = createContext<
  number | FloatingSettingsLayout
>(0);
export const TitleScrollOriginContext = createContext<
  TitleScrollOrigin | undefined
>(undefined);
/** Changes when something above a title moves it without resizing it. */
export const TitlePositionContext = createContext(0);

export function useFloatingSettingsLayout(): FloatingSettingsLayout {
  const value = useContext(FloatingSettingsInsetContext);
  return typeof value === 'number' ? { inset: value } : value;
}

/** Only a visible title reports its rendered bounds. A 1pt VoiceOver-only
 * heading (such as Overview) must never position a visible control. */
export function useReportFloatingSettingsTitle(
  ref: RefObject<HostInstance | null>,
) {
  const value = useContext(FloatingSettingsInsetContext);
  const origin = useContext(TitleScrollOriginContext);
  const position = useContext(TitlePositionContext);
  const measure = typeof value === 'number' ? undefined : value.measureTitle;
  const painted = useRef(false);
  const retire = useRef<(() => void) | undefined>(undefined);
  const report = () => {
    retire.current?.();
    retire.current =
      painted.current && ref.current
        ? measure?.(ref.current, origin)
        : undefined;
  };
  useLayoutEffect(() => {
    if (painted.current && ref.current)
      retire.current = measure?.(ref.current, origin);
    return () => {
      retire.current?.();
      retire.current = undefined;
    };
  }, [measure, origin, position, ref]);
  if (!measure) return;
  return ({ nativeEvent: { layout } }: LayoutChangeEvent) => {
    painted.current = layout.width > 1 && layout.height > 1;
    report();
  };
}
