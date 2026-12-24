import { screen } from '@testing-library/react-native';
import { StyleSheet, type ViewStyle } from 'react-native';
import { layoutScreen } from './measuredLayout';

type Node = ReturnType<typeof screen.getByTestId>;
const styleOf = (node: Node | null) =>
  (StyleSheet.flatten(node?.props.style) ?? {}) as ViewStyle & {
    top?: number;
  };

/**
 * `x, y, w, h` in window points of every button in one row, where the layout
 * engine of the app puts it with everything else that is on the screen.
 */
export function topActionFrames(rowID: string, windowWidth: number) {
  if (!screen.queryByTestId(rowID)) return {};
  const nodes = layoutScreen({ width: windowWidth, height: 844, fontScale: 1 });
  return Object.fromEntries(
    nodes
      .filter(node => node.parents.at(-1)?.testID === rowID)
      .map(({ testID, x, y, width, height }) => [
        testID,
        [x, y, width, height],
      ]),
  ) as Record<string, readonly number[]>;
}

/** The page's own buttons and Settings, as the navigation shell draws them. */
export const shellTopFrames = (windowWidth: number) => ({
  ...topActionFrames('navigation-floating-actions', windowWidth),
  ...topActionFrames('navigation-floating-settings', windowWidth),
});

/** The page keeps the whole safe height: no row or strip above its content. */
export function expectNoBand(safeTop: number) {
  const region = styleOf(screen.getByTestId('navigation-content-region'));
  expect(region.top ?? safeTop).toBe(safeTop);
  expect(screen.queryByTestId('navigation-route-floating-header')).toBeNull();
}
