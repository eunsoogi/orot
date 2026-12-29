import { act, render, screen } from '@testing-library/react-native';
import { StyleSheet, Text } from 'react-native';
import {
  mockMeasureInWindow,
  type WindowMeasurement,
} from '../../../test-support/measureInWindow';
import { appColors } from '../../layout/appColors';
import { appRadii } from '../../layout/appRadii';
import { appSpacing } from '../../layout/appSpacing';
import {
  NavigationRouteScrollView,
  useNavigationRouteScrollPosition,
} from '../NavigationRouteScrollView';
import * as viewport from '../navigationRouteScrollViewport';
import { routeDragDecorationGeometry } from '../RouteDragDecoration';

const clip = { x: 0, y: 62, width: 402, height: 812 };
const decoration = {
  id: 'lifted-card',
  tile: { x: 20, y: 68, width: 362, height: 100 },
  clip,
  outset: appSpacing.md,
  backgroundColor: appColors.surface,
  borderRadius: appRadii.xl,
};

const pieces = () =>
  screen.queryAllByTestId(/^lifted-card-overflow-\d+$/, {
    includeHiddenElements: true,
  });

function style(node: ReturnType<typeof screen.getByTestId>) {
  return StyleSheet.flatten(node.props.style);
}

test('paint geometry retains the full rounded surface and only distinct regions outside the native clip', () => {
  const corner = routeDragDecorationGeometry({
    ...decoration,
    tile: { x: 4, y: 66, width: 100, height: 100 },
  });
  expect(corner.surface).toEqual({ x: -8, y: 54, width: 124, height: 124 });
  expect(corner.pieces).toEqual([
    { x: -8, y: 54, width: 124, height: 8 },
    { x: -8, y: 62, width: 8, height: 116 },
  ]);
  const opposite = routeDragDecorationGeometry({
    ...decoration,
    tile: { x: 298, y: 770, width: 100, height: 100 },
  });
  expect(opposite.surface).toEqual({ x: 286, y: 758, width: 124, height: 124 });
  expect(opposite.pieces).toEqual([
    { x: 286, y: 874, width: 124, height: 8 },
    { x: 402, y: 758, width: 8, height: 116 },
  ]);
  expect(
    routeDragDecorationGeometry({
      ...decoration,
      tile: { ...decoration.tile, y: 100 },
    }).pieces,
  ).toEqual([]);
  // A partly offscreen card may lend only the 12pt decoration, never a
  // large blank representation of its ordinary clipped content.
  expect(
    routeDragDecorationGeometry({
      ...decoration,
      tile: { ...decoration.tile, y: 0 },
    }).pieces,
  ).toEqual([{ x: 8, y: 50, width: 386, height: 12 }]);
});

test('actual route drag lease owns the overflow paint without moving scroll or content, and a retired lease cannot repaint', async () => {
  let withhold = false;
  let delayed: WindowMeasurement | undefined;
  const measured = mockMeasureInWindow(function (
    this: { props: { testID?: string } },
    callback,
  ) {
    if (this.props.testID !== 'navigation-route-drag-decoration-host') return;
    if (withhold) delayed = callback;
    else callback(0, 62, 402, 812);
  });
  const read = jest.spyOn(viewport, 'readRouteScrollViewport').mockReturnValue({
    ...clip,
    offset: 0,
    content: {} as viewport.RouteScrollViewport['content'],
  });
  const context = {
    position: null as ReturnType<typeof useNavigationRouteScrollPosition>,
  };
  function Content() {
    context.position = useNavigationRouteScrollPosition();
    return <Text testID="ordinary-route-content">Ordinary content</Text>;
  }
  try {
    const view = await render(
      <NavigationRouteScrollView>
        <Content />
      </NavigationRouteScrollView>,
    );
    const scroll = screen.getByTestId('navigation-route-scroll');
    const scrollStyle = style(scroll);
    const content = screen.getByTestId('ordinary-route-content');
    expect(pieces()).toHaveLength(0);
    const host = screen.getByTestId('navigation-route-drag-decoration-host', {
      includeHiddenElements: true,
    });
    expect(style(host)).toMatchObject({
      position: 'absolute',
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
      direction: 'ltr',
    });
    expect(host.props).toMatchObject({
      pointerEvents: 'none',
      accessible: false,
      accessibilityElementsHidden: true,
    });
    let first: NonNullable<
      ReturnType<
        NonNullable<
          ReturnType<typeof useNavigationRouteScrollPosition>
        >['beginDragScroll']
      >
    >;
    await act(async () => {
      first = context.position!.beginDragScroll()!;
      first.paint(decoration);
    });
    expect(first!).toBeDefined();
    expect(context.position!.beginDragScroll()).toBeUndefined();
    expect(pieces()).toHaveLength(1);
    const piece = pieces()[0]!;
    // Native clip y=62, the 12pt surface starts y=56. The extra 6pt
    // lives on a sibling with its original corner radius, not the scroll.
    expect(style(piece)).toMatchObject({
      start: 8,
      top: -6,
      width: 386,
      height: 6,
      overflow: 'hidden',
    });
    expect(piece.props.pointerEvents).toBe('none');
    const paint = piece.children[0];
    expect(typeof paint).not.toBe('string');
    if (!paint || typeof paint === 'string') throw new Error('Missing paint');
    expect(style(paint)).toMatchObject({
      start: 0,
      top: 0,
      width: 386,
      height: 124,
      borderRadius: appRadii.xl,
      backgroundColor: appColors.surface,
    });
    expect(screen.getByTestId('navigation-route-scroll')).toBe(scroll);
    expect(style(scroll)).toEqual(scrollStyle);
    expect(screen.getByTestId('ordinary-route-content')).toBe(content);
    await act(async () => first!.release());
    expect(pieces()).toHaveLength(0);
    let second: typeof first;
    await act(async () => {
      second = context.position!.beginDragScroll()!;
      second.paint({ ...decoration, tile: { ...decoration.tile, y: 64 } });
    });
    await act(async () => {
      first!.paint(decoration);
      first!.release();
    });
    expect(style(pieces()[0]!)).toMatchObject({
      start: 8,
      top: -10,
      height: 10,
    });
    await act(async () => second!.release());
    expect(pieces()).toHaveLength(0);
    withhold = true;
    let third: typeof first;
    await act(async () => {
      third = context.position!.beginDragScroll()!;
      third.paint(decoration);
    });
    expect(pieces()).toHaveLength(0);
    await act(async () => third!.release());
    // A late Fabric measurement never publishes to a new or released owner.
    delayed!(0, 62, 402, 812);
    expect(pieces()).toHaveLength(0);
    withhold = false;
    let last: typeof first;
    await act(async () => {
      last = context.position!.beginDragScroll()!;
      last.paint(decoration);
    });
    expect(pieces()).toHaveLength(1);
    await view.unmount();
    await render(
      <NavigationRouteScrollView>
        <Content />
      </NavigationRouteScrollView>,
    );
    await act(async () => last!.paint(decoration));
    expect(pieces()).toHaveLength(0);
  } finally {
    measured.mockRestore();
    read.mockRestore();
  }
});
