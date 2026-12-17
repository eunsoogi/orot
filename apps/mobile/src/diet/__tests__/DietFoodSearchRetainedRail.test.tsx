import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import { DietEditorSheetSurface } from '../DietEditorSheetSurface';

const receipt = '788359e3-eaaa-44b6-adf2-343a921ea408';

test.each(['left', 'right'] as const)(
  'same-window %s Food Search close remains in the rail while the keyboard is opposite',
  async side => {
    const close = jest.fn();
    const tree = await render(
      <DietEditorSheetSurface
        glassClose
        edgeScrollIndicators
        cancelTestID="diet-food-search-close"
        onCancel={close}
        testID="diet-food-search-surface"
      >
        <TextInput testID="diet-food-search-input" />
      </DietEditorSheetSurface>,
    );
    const geometry = {
      windowBounds: { x: 0, y: 0, width: 880, height: 760 },
      safeAreaInsets: {
        top: 34,
        right: 0,
        bottom: 16,
        left: side === 'left' ? 84 : 0,
      },
      reservedRegionsSupported: true,
      reservedRegions: [],
      navigationSide: side,
      navigationFrame: {
        x: side === 'left' ? 16 : 816,
        y: 42,
        width: 48,
        height: 670,
      },
      dockedKeyboardFrame: { x: 100, y: 442, width: 680, height: 318 },
      attachedRailReceipt: receipt,
    };
    const emit = (nativeEvent: object) =>
      fireEvent(
        screen.getByTestId('navigation-window-geometry-sensor', {
          includeHiddenElements: true,
        }),
        'geometryChange',
        { nativeEvent },
      );
    await fireEvent(
      screen.getByTestId('diet-food-search-surface-stage'),
      'layout',
      {
        nativeEvent: { layout: { ...geometry.windowBounds, height: 442 } },
      },
    );
    await emit({ ...geometry, hasHinge: true, attachedRailReceipt: undefined });
    expect(screen.getByTestId('diet-food-search-close-surface')).toHaveProp(
      'dispatchRailAuthority',
      'inert:unproven',
    );
    expect(screen.getByTestId('diet-food-search-close')).toBeDisabled();
    await emit({ ...geometry, hasHinge: true });
    const getRail = () => screen.getByTestId('diet-food-search-close-surface');
    expect(getRail()).toHaveProp('layoutMode', side);
    expect(getRail()).toHaveProp('dispatchRailAuthority', receipt);
    const priorDispatch = getRail().props.onAction;
    await emit({ ...geometry, hingeObservationPending: true });
    expect(getRail()).toHaveProp('layoutMode', side);
    expect(getRail()).toHaveProp('dispatchRailAuthority', 'inert:' + receipt);
    await fireEvent(getRail(), 'action', {
      nativeEvent: { id: 'page:close-food-search', railAuthority: receipt },
    });
    await act(() =>
      priorDispatch({ nativeEvent: { id: 'page:close-food-search' } }),
    );
    expect(close).not.toHaveBeenCalled();
    expect(screen.getAllByTestId('diet-food-search-close')).toHaveLength(1);
    expect(screen.getByTestId('diet-food-search-input')).toBeVisible();
    await emit({ ...geometry, hasHinge: true });
    await fireEvent(getRail(), 'action', {
      nativeEvent: { id: 'page:close-food-search', railAuthority: receipt },
    });
    expect(close).toHaveBeenCalledTimes(1);
    await emit({ ...geometry, hasHinge: false });
    expect(screen.queryByTestId('diet-food-search-close-surface')).toBeNull();
    await fireEvent.press(screen.getByTestId('diet-food-search-close'));
    expect(close).toHaveBeenCalledTimes(2);
    await tree.unmount();
  },
);
