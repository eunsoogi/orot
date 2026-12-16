import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { StyleSheet } from 'react-native';
import { COMPACT_APP_SYMBOL_POINT_SIZE } from '../../layout/iconSizing';
import { ConfirmActionSheetSurface } from '../../layout/ConfirmActionSheetSurface';
import { FullScreenPhotoViewer } from '../../layout/FullScreenPhotoViewer';
import { type NavigationGlassSurfaceProps } from '../NavigationGlassSurface';
import { NavigationActionBar } from '../NavigationActionBar';
import { createNavigationController } from '../navigationController';
import {
  createNavigationGeometrySnapshot,
  type NavigationGeometryPayload,
} from '../navigationGeometry';
import { createNavigationRootTabs } from '../rootTabs';
import {
  NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT,
  NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  NavigationRootLayoutContext,
  resolveNavigationRootLayout,
} from '../navigationRootLayout';
import {
  dividedGeometry,
  openGeometry,
} from '../testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../testSupport/navigationSplitGeometry';

const mockRailSurfaces = new Map<string, NavigationGlassSurfaceProps>();

// Render the production fallback selected by the shared surface without UIKit.
jest.mock('../NavigationGlassSurface', () => ({
  NavigationGlassSurface: (props: NavigationGlassSurfaceProps) => {
    mockRailSurfaces.set(props.testID, props);
    const { NavigationGlassFallbackSurface: Fallback } = jest.requireActual(
      '../NavigationGlassFallbackSurface',
    );
    return <Fallback {...props} />;
  },
}));

const routes = [
  ['left split', 'left', leftSplitGeometry],
  ['right split', 'right', dividedGeometry],
  ['expanded', 'right', openGeometry],
] as const;

async function measureModal(
  geometry: NavigationGeometryPayload,
  side: 'left' | 'right',
  shortened = false,
) {
  const { width, height } = geometry.windowBounds;
  await fireEvent(
    screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    }),
    'geometryChange',
    {
      nativeEvent: {
        ...geometry,
        ...(shortened && {
          viewportBounds: { x: 0, y: 110, width, height: height - 110 },
        }),
        navigationSide: side,
        navigationFrame: {
          x: side === 'left' ? 0 : width - 48 - 18,
          y: 64,
          width: 48,
          height: height - 128,
        },
      },
    },
  );
}

function expectPitch(surface: string, ids: readonly string[]) {
  const dock = within(screen.getByTestId(surface));
  const buttons = dock.getAllByRole('button');
  expect(buttons.map(button => button.props.testID)).toEqual(ids);
  const [first, second] = buttons;
  for (const button of buttons) {
    const glyph = button.children.find(
      child => typeof child === 'object' && 'pointSize' in child.props,
    );
    expect(glyph && typeof glyph === 'object' && glyph.props.pointSize).toBe(
      COMPACT_APP_SYMBOL_POINT_SIZE,
    );
  }
  expect(first?.parent).toBe(second?.parent);
  const height = StyleSheet.flatten(first?.props.style).minHeight as number;
  expect(height).toBe(NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT);
  const gap = StyleSheet.flatten(first?.parent?.props.style).gap ?? 0;
  expect(height + gap).toBe(
    NAVIGATION_CONTEXTUAL_RAIL_CONTROL_HEIGHT +
      NAVIGATION_CONTEXTUAL_RAIL_STACK_SPACING,
  );
  return buttons;
}

describe.each(routes)(
  '%s uses the same pitch for equivalent contextual actions',
  (_name, side, geometry) => {
    const layout = resolveNavigationRootLayout(
      createNavigationGeometrySnapshot(geometry),
    );

    test.each(['root', 'detail'] as const)(
      '%s page action stack',
      async kind => {
        const controller = createNavigationController<'root' | 'detail'>(
          'root',
        );
        if (kind === 'detail') controller.push('detail');
        const select = jest.fn();
        const remove = jest.fn();
        await render(
          <NavigationRootLayoutContext.Provider value={layout}>
            <NavigationActionBar
              controller={controller}
              rootTabs={
                kind === 'root'
                  ? createNavigationRootTabs('records', jest.fn())
                  : undefined
              }
              pageActions={[
                {
                  id: 'first',
                  label: '첫 번째',
                  accessibilityLabel: '첫 번째',
                  testID: 'first-action',
                  onPress: select,
                },
                {
                  id: 'second',
                  label: '두 번째',
                  accessibilityLabel: '두 번째',
                  testID: 'second-action',
                  onPress: remove,
                  disabled: true,
                },
              ]}
            />
          </NavigationRootLayoutContext.Provider>,
        );
        expect(layout.placement).toBe('right');
        if (layout.placement === 'right')
          expect(layout.railSide ?? 'right').toBe(side);
        const [first, second] = expectPitch('navigation-page-action-surface', [
          'first-action',
          'second-action',
        ]);
        const host = mockRailSurfaces.get('navigation-page-action-surface');
        const { railTopInset, railBottomInset, railAvailableHeight } = host!;
        const group = StyleSheet.flatten(first!.parent!.props.style);
        expect(group.top).toBeUndefined();
        expect(group.bottom).toBe(railBottomInset);
        expect(group[side]).toBe(host!.railRightInset);
        const end = railAvailableHeight! - group.bottom;
        const centers = [end - 84, end - 24];
        // Neither side reserves an interval for the non-action at the edge.
        expect(centers).toEqual([railTopInset! + 24, railTopInset! + 84]);
        expect(centers[1]! - centers[0]!).toBe(60);
        expect(second).toBeDisabled();
        await fireEvent.press(first!);
        expect(select).toHaveBeenCalledTimes(1);
        expect(remove).not.toHaveBeenCalled();
      },
    );

    test('photo viewer Close and Delete stack', async () => {
      const close = jest.fn();
      const remove = jest.fn();
      await render(
        <NavigationRootLayoutContext.Provider value={layout}>
          <FullScreenPhotoViewer
            photoURI="file:///synthetic.jpg"
            closeLabel="사진 닫기"
            imageLabel="합성 사진"
            onClose={close}
            deletePhoto={{ label: '사진 삭제', onPress: remove }}
            testID="spacing-photo"
          />
        </NavigationRootLayoutContext.Provider>,
      );
      await measureModal(geometry, side);
      const [first, second] = expectPitch('spacing-photo-close-surface', [
        'spacing-photo-close',
        'spacing-photo-delete',
      ]);
      await fireEvent.press(first!);
      await fireEvent.press(second!);
      expect(close).toHaveBeenCalledTimes(1);
      expect(remove).toHaveBeenCalledTimes(1);
    });

    test('confirm sheet Close and Save stack', async () => {
      const close = jest.fn();
      const save = jest.fn();
      await render(
        <ConfirmActionSheetSurface
          cancel={{ id: 'page:close', label: '닫기', testID: 'close-action' }}
          confirm={{ id: 'page:save', label: '저장', testID: 'save-action' }}
          confirmDisabled
          railWithinSheet
          onCancel={close}
          onConfirm={save}
          dockTestID="spacing-sheet-dock"
          windowTestID="spacing-sheet"
        >
          {null}
        </ConfirmActionSheetSurface>,
      );
      await measureModal(geometry, side, true);
      const [first, second] = expectPitch('spacing-sheet-dock', [
        'close-action',
        'save-action',
      ]);
      expect(second).toBeDisabled();
      await fireEvent.press(first!);
      expect(close).toHaveBeenCalledTimes(1);
      expect(save).not.toHaveBeenCalled();
    });
  },
);
