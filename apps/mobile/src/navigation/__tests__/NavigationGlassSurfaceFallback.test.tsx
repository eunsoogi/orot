import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet, Text, View } from 'react-native';
import { NavigationGeometryProvider } from '../NavigationGeometryProvider';
import { attached, windowID } from '../testSupport/physicalRailHarness';
import { openGeometry } from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';
import { measuredRailActionPages } from '../navigationMeasuredActionGeometry';
import { FullScreenPhotoViewer } from '../../layout/FullScreenPhotoViewer';
import * as glassIcon from '../../layout/GlassIconButton';
import { NavigationGlassSurface } from '../NavigationGlassSurface';

jest.mock('react-native/Libraries/ReactNative/requireNativeComponent', () => {
  const mockNativeComponent = jest.requireActual(
    '@react-native/jest-preset/jest/mockNativeComponent',
  ).default;

  return {
    __esModule: true,
    // The local override replaces the Jest setup adapter entirely. Exercise
    // both React fallbacks instead of returning an inert mock UIKit icon.
    default: (name: string) =>
      name === 'NavigationGlassView' || name === 'GlassIconButton'
        ? null
        : mockNativeComponent(name),
  };
});

test.each(['left', 'right'] as const)(
  'the React fallback requests touch pass-through for the %s rail background',
  async side => {
    // The side rail overlaps the separate page action dock. Only its children
    // should intercept touches. The compact bottom surface keeps its default.
    const { rerender } = await render(
      <NavigationGlassSurface layoutMode={side} testID="navigation-surface">
        <Text>Back</Text>
      </NavigationGlassSurface>,
    );

    expect(screen.getByTestId('navigation-surface')).toHaveProp(
      'pointerEvents',
      'box-none',
    );
    expect(screen.getByText('Back')).toBeVisible();

    await rerender(
      <NavigationGlassSurface layoutMode="bottom" testID="navigation-surface">
        <Text>Back</Text>
      </NavigationGlassSurface>,
    );
    expect(
      screen.getByTestId('navigation-surface').props.pointerEvents,
    ).toBeUndefined();
  },
);

test('compact photo viewer renders a single accessible Close in its safe overlay', async () => {
  const close = jest.fn();
  await render(
    <FullScreenPhotoViewer
      photoURI="file:///synthetic-photo.jpg"
      onClose={close}
      closeLabel="사진 닫기"
      imageLabel="합성 사진"
      testID="synthetic-photo"
    />,
  );
  const controls = screen.getByTestId('synthetic-photo-controls');
  expect(controls).toHaveProp('pointerEvents', 'box-none');
  expect(screen.queryByTestId('synthetic-photo-close-surface')).toBeNull();
  const button = within(controls).getByRole('button', { name: '사진 닫기' });
  expect(StyleSheet.flatten(button.props.style)).toMatchObject({
    width: 44,
    height: 44,
  });
  expect(screen.getAllByRole('button')).toHaveLength(1);
  await fireEvent.press(button);
  expect(close).toHaveBeenCalledTimes(1);
});

/** Both rail sides use the native window clip with a nonzero React host origin. */
test.each([
  ['left', leftSplitGeometry, 44],
  ['right', openGeometry, 51],
] as const)(
  'places every direct compact %s fallback page inside its own measured clip',
  async (side, geometry, height) => {
    const actions = [
      {
        id: 'page:add',
        label: 'Add',
        accessibilityLabel: 'Add',
        testID: 'rail-add',
        systemImageName: 'plus',
      },
      {
        id: 'tab-overview',
        label: 'Overview',
        accessibilityLabel: 'Overview',
        testID: 'rail-tab',
        systemImageName: 'square.grid.2x2',
        rootTab: true,
        selected: true,
      },
    ];
    const physical = attached(side, geometry);
    const clip = { ...physical.navigationFrame, height };
    const host = { x: clip.x - 10, y: clip.y - 30, width: 68, height: 90 };
    const native = View as unknown as {
      prototype: {
        measureInWindow(
          receive: (x: number, y: number, w: number, h: number) => void,
        ): void;
      };
    };
    const measure = jest
      .spyOn(native.prototype, 'measureInWindow')
      .mockImplementation(receive =>
        receive(host.x, host.y, host.width, host.height),
      );
    const dispatch = jest.fn();
    const buttons = jest.spyOn(glassIcon, 'GlassIconButton');
    const view = await render(
      <NavigationGeometryProvider>
        <NavigationGlassSurface
          layoutMode={side}
          actions={actions}
          onAction={dispatch}
          testID="measured-react-rail"
          children={null}
          style={{ width: host.width, height: host.height }}
          scrollRailPlan={{
            identity: side + height,
            side,
            clip,
            pages: measuredRailActionPages(actions, height, 12),
          }}
        />
      </NavigationGeometryProvider>,
    );
    try {
      expect(screen.queryByTestId('navigation-short-rail')).toBeNull();
      const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      });
      await fireEvent(sensor, 'geometryChange', { nativeEvent: physical });
      const rail = screen.getByTestId('navigation-short-rail');
      expect(StyleSheet.flatten(rail.props.style)).toMatchObject({
        position: 'absolute',
        direction: 'ltr',
        start: 10,
        top: 30,
        width: 48,
        height,
      });
      expect(
        StyleSheet.flatten(screen.getByTestId('rail-add').props.style),
      ).toMatchObject({ width: 48, height: Math.min(height, 48) });
      expect(screen.queryByRole('button', { name: 'Overview' })).toBeNull();
      await fireEvent.press(screen.getByTestId('rail-add'));
      expect(dispatch).toHaveBeenCalledTimes(1);
      await fireEvent.scroll(rail, {
        nativeEvent: { contentOffset: { x: 0, y: height / 2 } },
      });
      expect(screen.queryByRole('button', { name: 'Add' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Overview' })).toBeNull();
      await fireEvent.scroll(rail, {
        nativeEvent: { contentOffset: { x: 0, y: height } },
      });
      const tab = screen.getByRole('button', { name: 'Overview' });
      expect(StyleSheet.flatten(tab.props.style)).toMatchObject({
        width: 48,
        height,
      });
      expect(tab).toHaveProp(
        'accessibilityState',
        expect.objectContaining({ selected: true }),
      );
      await fireEvent.press(tab);
      expect(dispatch.mock.calls[1]?.[0].nativeEvent.id).toBe('tab-overview');
      const late = buttons.mock.calls
        .filter(([props]) => props.testID === 'rail-tab')
        .at(-1)![0].onPress!;
      // Same-window host movement must retire the formerly valid local rectangle.
      const originalX = host.x;
      host.x += 50;
      await fireEvent(screen.getByTestId('measured-react-rail'), 'layout', {
        nativeEvent: { layout: host },
      });
      expect(screen.queryByTestId('navigation-short-rail')).toBeNull();
      await act(() => late());
      expect(dispatch).toHaveBeenCalledTimes(2);
      host.x = originalX;
      await fireEvent(screen.getByTestId('measured-react-rail'), 'layout', {
        nativeEvent: { layout: host },
      });
      expect(screen.getByTestId('navigation-short-rail')).toBeVisible();
      await act(() => late());
      expect(dispatch).toHaveBeenCalledTimes(2);
      await act(() => {
        sensor.props.onGeometryChange({
          nativeEvent: { windowDetached: windowID },
        });
        late();
      });
      expect(dispatch).toHaveBeenCalledTimes(2);
      expect(screen.queryByTestId('navigation-short-rail')).toBeNull();
    } finally {
      await view.unmount();
      measure.mockRestore();
      buttons.mockRestore();
    }
  },
);
