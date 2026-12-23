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
  if (top) return headerPositions(top);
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
    // A row beside or above root tabs has no left offset: it ends at the margin.
    const { left, width } = StyleSheet.flatten(
      node?.props.style ?? { left: 0, width: windowWidth - 2 * 8 },
    ) as { left: number; width: number };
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

function headerPositions(top: ReturnType<typeof screen.getByTestId>) {
  const rows = top.children.filter(row => typeof row !== 'string');
  // One row keeps the same distance from the top; a second would move Delete down.
  expect(rows).toHaveLength(1);
  expect(rows[0]).toHaveStyle({ justifyContent: 'flex-end', gap: headerGap });
  const items = rows[0]!.children.filter(item => typeof item !== 'string');
  return Object.fromEntries(
    items.map((item, index) => [
      item.props.testID,
      headerGap + (items.length - 1 - index) * (headerTarget + headerGap),
    ]),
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

/**
 * The rule for Delete in one layout: the same direct place in every state, or in
 * More in every state, and never a place that More has in another state.
 */
export function expectSteadyDelete(
  states: readonly PageActionPositions[],
  deleteId: string,
  layout: string,
) {
  const places = (id: string) => [
    ...new Set(states.flatMap(state => (id in state ? [state[id]!] : []))),
  ];
  const direct = states.filter(state => deleteId in state).length;
  const more = places('navigation-page-action-overflow');
  expect({
    layout,
    steady: direct === 0 || direct === states.length,
    deletePlaces: places(deleteId).length,
    shared: places(deleteId).filter(place => more.includes(place)),
  }).toEqual({
    layout,
    steady: true,
    deletePlaces: direct ? 1 : 0,
    shared: [],
  });
  return direct > 0;
}
