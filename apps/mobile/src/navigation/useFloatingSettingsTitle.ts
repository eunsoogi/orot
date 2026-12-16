import { useMemo, useRef, useState, type ComponentRef } from 'react';
import type { HostInstance, View } from 'react-native';
import type { NavigationGeometryRect } from './navigationGeometry';

/** A heading and its gear agree in viewport coordinates, independent of safe
 * area, split-screen origin and the text's own parent padding. */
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
  const measureTitle = useMemo(() => {
    if (!pageKey) return;
    return (title: HostInstance) => {
      const host = viewport.current;
      if (!host) return;
      const id = ++request.current;
      let alive = true;
      title.measureLayout(host, (_x, y, width, height) => {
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
        const center = y + height / 2;
        setAnchor({ id, generation, center });
      });
      return () => {
        alive = false;
        if (latest.current === generation)
          setAnchor(previous => (previous?.id === id ? undefined : previous));
      };
    };
  }, [generation, pageKey]);
  return {
    viewport,
    measureTitle,
    center: anchor?.generation === generation ? anchor.center : undefined,
  };
}
