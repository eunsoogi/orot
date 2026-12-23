import '../../../test-support/mocks/safeArea';
import {
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { View } from 'react-native';
import { ConversationReferencePickerSheet } from '../ConversationReferencePickerSheet';
import { openGeometry } from '../../navigation/testSupport/navigationOpenGeometry';
import { leftSplitGeometry } from '../../navigation/testSupport/navigationSplitGeometry';

test.each([
  ['compact', undefined, 'full'],
  ['right', openGeometry, 'full'],
  ['left', leftSplitGeometry, 'full'],
  ['right', openGeometry, 'page'],
  ['left', leftSplitGeometry, 'page'],
  ['right', openGeometry, 'clipped'],
  ['left', leftSplitGeometry, 'clipped'],
] as const)(
  'uses one natively dismissible sheet and its own %s rail projection (%s, %s)',
  async (side, geometry, viewport) => {
    const close = jest.fn();
    await render(
      <ConversationReferencePickerSheet
        close={close}
        cancel={{ id: 'page:close-reference', testID: 'fixture-close' }}
        dockTestID="fixture-picker-dock"
        windowTestID="fixture-picker"
      >
        <View testID="fixture-picker-content" />
      </ConversationReferencePickerSheet>,
    );
    const modal = await screen.findByTestId('fixture-picker-sheet');
    const pick = within(modal);
    expect(modal).toHaveProp('presentationStyle', 'pageSheet');
    expect(modal).toHaveProp('allowSwipeDismissal', true);
    expect(
      pick.getByTestId('fixture-picker-grabber', {
        includeHiddenElements: true,
      }),
    ).toHaveProp('pointerEvents', 'none');
    expect(pick.queryByTestId('fixture-picker-dock-top-lane')).toBeNull();
    expect(pick.getByTestId('fixture-close')).toBeVisible();
    expect(pick.getByTestId('fixture-picker-dock')).toHaveProp(
      'layoutMode',
      'bottom',
    );
    if (geometry) {
      const { width, height } = geometry.windowBounds;
      const inset = side === 'right' ? 18 : 0;
      const viewportBounds =
        viewport === 'full'
          ? geometry.windowBounds
          : viewport === 'page'
            ? { x: 0, y: 110, width, height: height - 110 }
            : { x: 65, y: 110, width: width - 130, height: height - 110 };
      const navigationFrame = {
        x: side === 'left' ? inset : width - inset - 48,
        y: 64,
        width: 48,
        height: height - 128,
      };
      await fireEvent(
        pick.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        {
          nativeEvent: {
            ...geometry,
            viewportBounds,
            navigationSide: side,
            navigationFrame,
          },
        },
      );
      if (viewport === 'clipped') {
        // No complete physical target fits inside the centered sheet on either edge.
        const overlap =
          Math.min(
            viewportBounds.x + viewportBounds.width,
            navigationFrame.x + navigationFrame.width,
          ) - Math.max(viewportBounds.x, navigationFrame.x);
        expect(Math.max(0, overlap)).toBe(side === 'right' ? 1 : 0);
        const directDock = pick.getByTestId('fixture-picker-dock');
        expect(within(directDock).getByTestId('fixture-close')).toBeVisible();
        expect(pick.queryByTestId('fixture-picker-dock-top-lane')).toBeNull();
        expect(pick.getAllByTestId('fixture-close')).toHaveLength(1);
        expect(pick.getByTestId('fixture-picker-dock')).toHaveProp(
          'layoutMode',
          'bottom',
        );
      } else {
        expect(pick.getByTestId('fixture-picker-dock')).toHaveProp(
          'layoutMode',
          side,
        );
        expect(pick.queryByTestId('fixture-picker-dock-top-lane')).toBeNull();
      }
      if (viewport === 'page') {
        expect(pick.getByTestId('fixture-picker-dock')).toHaveProp(
          'railRightInset',
          inset,
        );
        expect(pick.getByTestId('fixture-picker-dock')).toHaveProp(
          'railAvailableHeight',
          height - 110,
        );
      }
    }
    expect(pick.getByTestId('fixture-picker-content')).toBeVisible();
    expect(close).not.toHaveBeenCalled();
    await fireEvent(modal, 'requestClose');
    expect(close).toHaveBeenCalledTimes(1);
    await fireEvent(pick.getByTestId('fixture-picker'), 'accessibilityEscape');
    expect(close).toHaveBeenCalledTimes(1);
  },
);
