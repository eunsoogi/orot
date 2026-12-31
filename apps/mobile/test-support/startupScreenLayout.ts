import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet, View } from 'react-native';
import type { NavigationGeometryPayload } from '../src/navigation/navigationGeometry';
import { openGeometry } from '../src/navigation/testSupport/navigationOpenGeometry';

/** One display, with the lane that the page insets and the rail leave. */
export const displays = {
  phone: {
    geometry: {
      windowBounds: { x: 0, y: 0, width: 393, height: 852 },
      safeAreaInsets: { top: 59, right: 0, bottom: 34, left: 0 },
      reservedRegionsSupported: true,
      reservedRegions: [],
      hasHinge: false,
    } satisfies NavigationGeometryPayload,
    lane: 353,
    tile: 353,
  },
  rail: {
    geometry: { ...openGeometry, hasHinge: true },
    lane: 819,
    tile: 402.5,
  },
};
export type Display = (typeof displays)[keyof typeof displays];

type Host = {
  props: { testID?: string; style?: unknown };
};
type Measured = (
  callback: (x: number, y: number, width: number, height: number) => void,
) => void;
const cardPadding = 16;
// Different heights, so a tile in the wrong place cannot look right.
const heights: Record<string, number> = {
  sleep: 310,
  heartRate: 420,
  bodyMass: 290,
  steps: 300,
  workouts: 330,
  bloodPressure: 340,
};

/** The size the system gives one part, from the width the app asks for. */
function sizeOf({ props }: Host, { lane, tile }: Display) {
  const id = props.testID ?? '';
  const metric = id.replace('overview-metric-tile-', '');
  const { width: asked } = StyleSheet.flatten(props.style as object) as {
    width?: number | string;
  };
  if (metric in heights)
    return {
      width: typeof asked === 'number' ? asked : lane,
      height: heights[metric]!,
    };
  if (id.startsWith('overview-metric-chart-container-'))
    return { width: tile - 2 * cardPadding, height: 176 };
  return laneParts.includes(id) ? { width: lane, height: 200 } : undefined;
}
const laneParts = [
  'overview-report-launchers',
  'overview-next-visit-panel',
  'overview-metric-grid',
];

export function mockDisplay(display: Display) {
  const { width, height } = display.geometry.windowBounds;
  const window = jest
    .spyOn(require('react-native'), 'useWindowDimensions')
    .mockReturnValue({ width, height, scale: 3, fontScale: 1 });
  const measure = jest
    .spyOn(View.prototype as unknown as { measure: Measured }, 'measure')
    .mockImplementation(function (this: Host, callback) {
      const size = sizeOf(this, display);
      callback(0, 0, size?.width ?? 0, size?.height ?? 0);
    } as Measured);
  return () => {
    window.mockRestore();
    measure.mockRestore();
  };
}

/** The window and its rail, which UIKit reports under the splash. */
export async function reportDisplay({ geometry }: Display) {
  await fireEvent(
    screen
      .getAllByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      })
      .at(-1)!,
    'geometryChange',
    { nativeEvent: geometry },
  );
}

type Drawn = Extract<
  ReturnType<typeof screen.toJSON>,
  { props: Record<string, unknown> }
>;

function walk(node: unknown, visit: (node: Drawn) => boolean | void) {
  if (Array.isArray(node)) node.forEach(child => walk(child, visit));
  else if (node && typeof node === 'object' && visit(node as Drawn) !== false)
    walk((node as Drawn).children, visit);
}

/** The later layout events of every measured part, with the same sizes. */
export async function reportLayouts(display: Display) {
  const ids: string[] = [];
  walk(screen.toJSON(), ({ props }) => {
    if (props.onLayout && sizeOf({ props }, display)) ids.push(props.testID);
  });
  for (const id of ids) {
    const { props } = screen.getByTestId(id);
    await fireEvent(screen.getByTestId(id), 'layout', {
      nativeEvent: { layout: { ...sizeOf({ props }, display), x: 0, y: 0 } },
    });
  }
  return ids;
}

const layoutKey =
  /^(width|height|min|max|x\d?$|y\d?$|d$|start|end|left|right|top|bottom|position|display|flex|align|justify|margin|padding|gap|rowGap|columnGap|transform|viewBox)/;

/** Every layout value the app sets in each part, or `null` for a part that is
 * not drawn. */
export function layoutValues(parts: readonly string[], except: string) {
  const found: Record<string, unknown[] | null> = Object.fromEntries(
    parts.map(id => [id, null]),
  );
  walk(screen.toJSON(), root => {
    const id = root.props.testID;
    if (!parts.includes(id)) return;
    const values: unknown[] = [];
    walk(root, ({ type, props }) => {
      if (props.testID === except) return false;
      const all = { ...props, ...StyleSheet.flatten(props.style) };
      values.push([
        props.testID ?? type,
        Object.fromEntries(
          Object.entries(all).filter(
            ([key, value]) =>
              layoutKey.test(key) && typeof value !== 'function',
          ),
        ),
      ]);
    });
    found[id] = values;
  });
  return found;
}
