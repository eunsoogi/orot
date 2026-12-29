import {
  useCallback,
  useImperativeHandle,
  useRef,
  useState,
  type ComponentRef,
  type Ref,
} from 'react';
import { StyleSheet, View, type ColorValue } from 'react-native';
import {
  intersectNavigationFrames,
  subtractNavigationFrame,
  type NavigationGeometryRect,
} from './navigationGeometry';
import { sameFrame } from './navigationViewportMeasurement';

type Point = Readonly<{ x: number; y: number }>;
export type RouteDragDecoration = Readonly<{
  id: string;
  tile: NavigationGeometryRect;
  clip: NavigationGeometryRect;
  outset: number;
  backgroundColor: ColorValue;
  borderRadius: number;
}>;

function grow(frame: NavigationGeometryRect, outset: number) {
  return {
    x: frame.x - outset,
    y: frame.y - outset,
    width: frame.width + 2 * outset,
    height: frame.height + 2 * outset,
  };
}

/** Keep the scroll clip and its usual content unchanged. Paint only the new
 * decoration beyond that clip, through disjoint rectangular masks which
 * preserve the shape's original radius. Never expose a whole offscreen tile. */
export function routeDragDecorationGeometry(decoration: RouteDragDecoration) {
  const { tile, clip, outset } = decoration;
  const surface = grow(tile, outset);
  const reachable = intersectNavigationFrames(surface, grow(clip, outset));
  return {
    surface,
    pieces: reachable ? subtractNavigationFrame(reachable, clip) : [],
  };
}

function relative(frame: NavigationGeometryRect, origin: Point) {
  return {
    start: frame.x - origin.x,
    top: frame.y - origin.y,
    width: frame.width,
    height: frame.height,
  };
}

type Decoration = Readonly<{
  payload: RouteDragDecoration;
  origin: Point;
}>;

/** One non-interactive route sibling outside the ScrollView's native clip.
 * The lease owns its contents; clearing a lease removes every painted piece. */
function RouteDragDecorationHost({
  ref,
}: {
  readonly ref: Ref<DecorationHandle>;
}) {
  const host = useRef<ComponentRef<typeof View>>(null);
  const [current, setCurrent] = useState<Decoration>();
  const paint = useCallback((payload?: RouteDragDecoration) => {
    // Fabric supplies this synchronously. A missing/late measurement cannot
    // paint over another route or use an old view's physical position.
    const sample: { origin?: Point } = {};
    if (payload && routeDragDecorationGeometry(payload).pieces.length)
      host.current?.measureInWindow((x, y, width, height) => {
        if (
          [width, height, x, y].every(Number.isFinite) &&
          width > 0 &&
          height > 0
        )
          sample.origin = { x, y };
      });
    const origin = sample.origin;
    setCurrent(previous => {
      if (!payload || !origin) return undefined;
      if (
        previous?.payload.id === payload.id &&
        previous.payload.backgroundColor === payload.backgroundColor &&
        previous.payload.borderRadius === payload.borderRadius &&
        previous.payload.outset === payload.outset &&
        previous.origin.x === origin.x &&
        previous.origin.y === origin.y &&
        sameFrame(previous.payload.tile, payload.tile) &&
        sameFrame(previous.payload.clip, payload.clip)
      )
        return previous;
      return { payload, origin };
    });
  }, []);
  useImperativeHandle(ref, () => ({ paint }), [paint]);
  const geometry = current && routeDragDecorationGeometry(current.payload);
  return (
    <View
      ref={host}
      collapsable={false}
      testID="navigation-route-drag-decoration-host"
      pointerEvents="none"
      accessible={false}
      accessibilityElementsHidden
      style={styles.host}
    >
      {current &&
        geometry?.pieces.map((piece, index) => (
          <View
            key={index}
            collapsable={false}
            testID={`${current.payload.id}-overflow-${index}`}
            pointerEvents="none"
            accessible={false}
            style={[styles.piece, relative(piece, current.origin)]}
          >
            <View
              collapsable={false}
              testID={`${current.payload.id}-overflow-paint-${index}`}
              pointerEvents="none"
              accessible={false}
              style={[
                styles.paint,
                relative(geometry.surface, piece),
                {
                  borderRadius: current.payload.borderRadius,
                  backgroundColor: current.payload.backgroundColor,
                },
              ]}
            />
          </View>
        ))}
    </View>
  );
}

type DecorationHandle = { paint(payload?: RouteDragDecoration): void };

/** Keep animation-frame decoration updates inside its native sibling. The
 * actual ScrollView and its content do not rerender for these updates. */
export function useRouteDragDecoration() {
  const host = useRef<DecorationHandle>(null);
  const paint = useCallback((payload?: RouteDragDecoration) => {
    host.current?.paint(payload);
  }, []);
  return { paint, surface: <RouteDragDecorationHost ref={host} /> };
}

const styles = StyleSheet.create({
  host: { ...StyleSheet.absoluteFill, direction: 'ltr' },
  piece: { position: 'absolute', overflow: 'hidden' },
  paint: { position: 'absolute' },
});
