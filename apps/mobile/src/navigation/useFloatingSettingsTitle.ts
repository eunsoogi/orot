import { useMemo, useRef, useState, type ComponentRef } from 'react';
import type { View } from 'react-native';
import type { MeasureTitle } from '../layout/floatingSettingsInset';
import type { NavigationGeometryRect } from './navigationGeometry';

/** A title and the buttons beside it agree in viewport coordinates, independent
 * of safe area, split-screen origin, scrolling and the text's own padding. */
export function useFloatingSettingsTitle(
  pageKey: string | undefined,
  lane: NavigationGeometryRect | undefined,
  frameTop: number,
) {
  const viewport = useRef<ComponentRef<typeof View>>(null);
  const latest = useRef<object | null>(null);
  const request = useRef(0);
  const [anchor, setAnchor] = useState<{
    generation: object;
    id: number;
    center: number;
  }>();
  const { x, y: laneY, width: laneWidth, height: laneHeight } = lane ?? {};
  const generation = useMemo(
    () => ({
      pageKey,
      x,
      y: laneY,
      width: laneWidth,
      height: laneHeight,
      frameTop,
    }),
    [pageKey, x, laneY, laneWidth, laneHeight, frameTop],
  );
  latest.current = generation;
  const measureTitle = useMemo<MeasureTitle | undefined>(() => {
    if (!pageKey) return;
    return (title, origin) => {
      const host = viewport.current;
      if (!host) return;
      const id = ++request.current;
      let alive = true;
      // A scrolled title is read where it rests, not where it is now.
      let scrolled = 0;
      const scroll = origin?.scroll();
      const content = origin?.content();
      if (scroll?.measureLayout && content?.measureLayout)
        scroll.measureLayout(host, (_x, top) =>
          content.measureLayout(host, (_left, y) => {
            if (Number.isFinite(top - y)) scrolled = top - y;
          }),
        );
      title.measureLayout(host, (_x, measured, width, height) => {
        const y = measured + scrolled;
        if (
          !alive ||
          id !== request.current ||
          generation !== latest.current ||
          !Number.isFinite(y + height) ||
          y < 0 ||
          !(width > 1) ||
          !(height > 1)
        )
          return;
        setAnchor({ id, generation, center: y + height / 2 });
      });
      return () => {
        alive = false;
        if (latest.current === generation)
          setAnchor(previous => (previous?.id === id ? undefined : previous));
      };
    };
  }, [generation, pageKey]);
  const current = anchor?.generation === generation ? anchor : undefined;
  return {
    viewport,
    measureTitle,
    center: current?.center,
  };
}
