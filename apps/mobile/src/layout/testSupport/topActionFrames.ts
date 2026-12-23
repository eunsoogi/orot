import { screen } from '@testing-library/react-native';
import { StyleSheet, type ViewStyle } from 'react-native';

type Node = ReturnType<typeof screen.getByTestId>;
const styleOf = (node: Node | null) =>
  (StyleSheet.flatten(node?.props.style) ?? {}) as ViewStyle & {
    right?: number;
    top?: number;
    gap?: number;
    width?: number;
    height?: number;
  };

/**
 * `x, y, w, h` in window points of every button in one row, from the styles the
 * renderer really writes: the row, its place in the safe frame and each button.
 * The host renderer has no layout engine; the window width is an input.
 */
export function topActionFrames(rowID: string, windowWidth: number) {
  const row = screen.queryByTestId(rowID);
  if (!row) return {};
  const { top = 0, right = 0, gap = 0, position } = styleOf(row);
  expect(position).toBe('absolute');
  // Shell rows lie in the safe frame, modal rows directly in their window.
  const shell = rowID.startsWith('navigation-floating-');
  const frame = shell ? styleOf(row.parent!.parent) : {};
  const buttons = row.children.filter(
    (child): child is Node => typeof child !== 'string',
  );
  let trailing = windowWidth - (Number(frame.right) || 0) - right;
  const frames: [string, readonly number[]][] = [];
  for (const button of [...buttons].reverse()) {
    const { width = 0, height = 0 } = styleOf(button);
    trailing -= width;
    frames.unshift([
      button.props.testID,
      [trailing, (Number(frame.top) || 0) + top, width, height],
    ]);
    trailing -= gap;
  }
  return Object.fromEntries(frames) as Record<string, readonly number[]>;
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
