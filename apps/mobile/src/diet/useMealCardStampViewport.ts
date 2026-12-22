import {
  type ComponentRef,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useWindowDimensions, type View } from 'react-native';
import { useNavigationContentFrame } from '../navigation/navigationContentFrame';
import { useNavigationRouteScrollPosition } from '../navigation/NavigationRouteScrollView';
import { DietMealCardPlacementContext } from './dietMealCardPlacement';

/** A mounted day is not necessarily visible. Stamp only a measured photo frame
 * inside the active route viewport; never use scroll position as photo authority. */
export function useMealCardStampViewport(current: () => boolean) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  const owner = useRef(current);
  owner.current = current;
  const { width, height } = useWindowDimensions();
  const shared = useNavigationContentFrame()?.availableContentFrame;
  const x = shared?.x ?? 0;
  const y = shared?.y ?? 0;
  const right = x + (shared?.width ?? width);
  const bottom = y + (shared?.height ?? height);
  const scroll = useNavigationRouteScrollPosition();
  const owned = current();
  const geometry = `${x}/${y}/${right}/${bottom}`;
  const [measurement, setMeasurement] = useState<{
    geometry: string;
    visible: boolean;
  }>();
  const visible =
    owned && measurement?.geometry === geometry && measurement.visible;
  const visibleRef = useRef(false);
  const epoch = useRef(0);
  const pending = useRef<number | null>(null);
  const onLayout = useCallback(() => {
    if (pending.current !== null) return;
    pending.current = requestAnimationFrame(() => {
      pending.current = null;
      const issued = ++epoch.current;
      ref.current?.measureInWindow((left, top, w, h) => {
        if (issued !== epoch.current) return;
        const next =
          owner.current() &&
          w > 0 &&
          h > 0 &&
          left < right &&
          left + w > x &&
          top < bottom &&
          top + h > y;
        visibleRef.current = next;
        setMeasurement(previous =>
          previous?.geometry === geometry && previous.visible === next
            ? previous
            : { geometry, visible: next },
        );
      });
    });
  }, [bottom, geometry, right, x, y]);
  const invalidateMeasurement = useCallback(() => {
    epoch.current++;
    if (pending.current !== null) cancelAnimationFrame(pending.current);
    pending.current = null;
    visibleRef.current = false;
  }, []);
  useEffect(() => {
    const remove = scroll?.observeViewportScroll(onLayout);
    onLayout();
    return () => {
      invalidateMeasurement();
      remove?.();
    };
  }, [invalidateMeasurement, onLayout, owned, scroll]);
  const placement = useContext(DietMealCardPlacementContext);
  // The grid can move this card into view without a scroll or a layout event.
  useEffect(() => onLayout(), [onLayout, placement]);
  const isCurrent = useCallback(
    () => visibleRef.current && owner.current(),
    [],
  );
  return {
    ref,
    onLayout,
    visible,
    isCurrent,
    measured: measurement?.geometry === geometry,
  };
}
