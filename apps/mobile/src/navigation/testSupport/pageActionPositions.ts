import { act, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT as control,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING as spacing,
} from '../navigationRootLayout';
import { splitRailAnchors } from '../navigationRailAnchorLayout';
import type { NavigationGlassAction } from '../NavigationGlassSurface';

export type PageActionPositions = Readonly<Record<string, number>>;

const step = control + spacing;
/** NavigationTopChrome: 44pt targets, 8pt gaps and padding. */
const headerTarget = 44;
const headerGap = 8;
/** The row has 8pt margins; NavigationGlassView adds 2pt inside a page dock. */
const rowInset = 8 + 2;

/**
 * Where each visible page action ends, measured from the fixed end of its layout:
 * the rail bottom, or the trailing window edge. It applies the published insets the
 * way UIKit does (NavigationRailActionPlacement.swift, NavigationGlassComponents.swift).
 * It is a JavaScript model of those frames, not a native measurement.
 */
export function pageActionPositions(windowWidth: number): PageActionPositions {
  const top = screen.queryByTestId('navigation-top-chrome');
  if (top) return headerPositions(windowWidth);
  const dock = screen.queryByTestId('navigation-page-action-surface');
  if (!dock) return {};
  const actions = dock.props.actions as readonly NavigationGlassAction[];
  const ends = (items: typeof actions, from: number) =>
    items.map(({ testID }, index) => [
      testID,
      from + (items.length - 1 - index) * step,
    ]);
  if (dock.props.layoutMode === 'bottom') {
    let node = dock.parent;
    while (node && StyleSheet.flatten(node.props.style)?.left === undefined)
      node = node.parent;
    const { left, width } = StyleSheet.flatten(node!.props.style) as {
      left: number;
      width: number;
    };
    return Object.fromEntries(
      ends(actions, windowWidth - 2 * 8 - left - width + rowInset),
    );
  }
  const { railTopInset, railBottomInset, railAvailableHeight } = dock.props;
  const groups = splitRailAnchors(actions);
  return Object.fromEntries([
    ...groups.top.map(({ testID }, index) => [
      testID,
      railAvailableHeight - railTopInset - index * step - control,
    ]),
    ...ends(groups.bottom, railBottomInset),
  ]);
}

function headerPositions(windowWidth: number) {
  const row = screen.getByTestId('navigation-hosted-route-actions');
  expect(row).toHaveStyle({ position: 'absolute', gap: headerGap });
  expect(screen.queryByTestId('navigation-floating-action-pages')).toBeNull();
  const { start, width } = StyleSheet.flatten(row.props.style);
  const items = row.children.filter(item => typeof item !== 'string');
  for (const item of items)
    expect(item).toHaveStyle({ width: headerTarget, height: headerTarget });
  const trailing = windowWidth - start - width;
  return Object.fromEntries(
    items
      .map((item, index) => [
        item.props.testID,
        trailing + (items.length - 1 - index) * (headerTarget + headerGap),
      ])
      .filter(([id]) => id !== 'navigation-back'),
  );
}

/** The layout that really shows the page actions, so a test cannot pass on another one. */
export function pageActionLayout(): 'top' | 'left' | 'right' | 'bottom' {
  return screen.queryByTestId('navigation-top-chrome')
    ? 'top'
    : screen.getByTestId('navigation-page-action-surface').props.layoutMode;
}

/** Answer the bottom row's measurement with UIKit's icon width for page actions. */
export async function measureBottomRow(windowWidth: number) {
  const surface = screen.queryByTestId('navigation-bar-native-surface', {
    includeHiddenElements: true,
  });
  const request = surface?.props.pageMetricsRequest;
  if (!surface || !request) return;
  const sizes = request.actions.map(() => control);
  await act(async () =>
    surface.props.onPageMetrics({
      nativeEvent: {
        revision: request.revision,
        width: windowWidth,
        widths: sizes,
        baselineWidths: sizes,
        heights: sizes,
      },
    }),
  );
}
