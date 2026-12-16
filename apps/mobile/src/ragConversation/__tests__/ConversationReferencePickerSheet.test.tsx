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
  ['compact', undefined],
  ['right', openGeometry],
  ['left', leftSplitGeometry],
] as const)(
  'uses one natively dismissible sheet and its own %s rail projection',
  async (side, geometry) => {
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
    expect(pick.getByTestId('fixture-picker-dock')).toHaveProp(
      'layoutMode',
      'bottom',
    );
    if (geometry) {
      const { width, height } = geometry.windowBounds;
      const inset = side === 'right' ? 18 : 0;
      await fireEvent(
        pick.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        {
          nativeEvent: {
            ...geometry,
            navigationSide: side,
            navigationFrame: {
              x: side === 'left' ? inset : width - inset - 48,
              y: 64,
              width: 48,
              height: height - 128,
            },
          },
        },
      );
      expect(pick.getByTestId('fixture-picker-dock')).toHaveProp(
        'layoutMode',
        side,
      );
    }
    expect(pick.getByTestId('fixture-picker-content')).toBeVisible();
    expect(close).not.toHaveBeenCalled();
    await fireEvent(modal, 'requestClose');
    expect(close).toHaveBeenCalledTimes(1);
    await fireEvent(pick.getByTestId('fixture-picker'), 'accessibilityEscape');
    expect(close).toHaveBeenCalledTimes(1);
  },
);
