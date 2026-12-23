import '../../../test-support/mocks/safeArea';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { TextInput } from 'react-native';
import { DietEditorSheetSurface } from '../DietEditorSheetSurface';

const receipt = '788359e3-eaaa-44b6-adf2-343a921ea408';
const firstWindow = '17dc5743-a01b-4096-81a1-49b578af8233';
const nextWindow = 'ad8d5015-e43d-431c-815d-573644709ca3';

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
      navigationWidth: 48,
      navigationFrame: {
        x: side === 'left' ? 16 : 816,
        y: 42,
        width: 48,
        height: 670,
      },
      dockedKeyboardFrame: { x: 100, y: 442, width: 680, height: 318 },
      attachedRailReceipt: receipt,
      windowObservationID: firstWindow,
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
        // The editor's content is shorter than a control; the usable axis is
        // owned by its window outside the same, still-visible keyboard.
        nativeEvent: { layout: { ...geometry.windowBounds, height: 32 } },
      },
    );
    await emit({ ...geometry, hasHinge: true, attachedRailReceipt: undefined });
    const getRail = () => screen.getByTestId('diet-food-search-close-surface');
    const owner = getRail().props.railActionOwner;
    expect(owner).toEqual(expect.any(String));
    expect(screen.getByTestId('diet-food-search-close')).toBeEnabled();
    await emit({ ...geometry, hasHinge: true });
    expect(getRail()).toHaveProp('layoutMode', side);
    await emit({
      ...geometry,
      hasHinge: true,
      navigationFrame: { ...geometry.navigationFrame, height: 48 },
      attachedRailReceipt: 'f565b032-94f4-4fa3-a574-e01a2b63e504',
    });
    expect(getRail()).toHaveProp('layoutMode', side);
    const priorDispatch = getRail().props.onAction;
    await emit({
      ...geometry,
      hingeObservationPending: true,
      navigationSide: undefined,
      navigationWidth: undefined,
      navigationFrame: undefined,
      attachedRailReceipt: undefined,
    });
    expect(getRail()).toHaveProp('layoutMode', side);
    expect(getRail()).toHaveProp('railActionOwner', owner);
    await fireEvent.press(screen.getByTestId('diet-food-search-close'));
    await act(() =>
      priorDispatch({ nativeEvent: { id: 'page:close-food-search' } }),
    );
    expect(close).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('diet-food-search-close')).toHaveLength(1);
    expect(screen.getByTestId('diet-food-search-input')).toBeVisible();
    await emit({ ...geometry, hasHinge: true });
    await fireEvent(getRail(), 'action', {
      nativeEvent: { id: 'page:close-food-search', railActionOwner: owner },
    });
    expect(close).toHaveBeenCalledTimes(2);
    await emit({
      ...geometry,
      hasHinge: true,
      dockedKeyboardFrame: { x: 0, y: 442, width: 880, height: 318 },
    });
    // The keyboard can leave only part of the rail useful; it does not
    // reassign ownership to the app's header.
    expect(getRail()).toHaveProp('layoutMode', side);
    expect(screen.queryByTestId('diet-food-search-close')).toBeNull();
    expect(screen.queryByTestId('modal-direct-bottom-dock')).toBeNull();
    await fireEvent(
      screen.getByTestId('diet-food-search-surface'),
      'accessibilityEscape',
    );
    expect(close).toHaveBeenCalledTimes(3);
    // Swift reports hinge and mounted frame independently during transition.
    // A false hinge with a still-mounted side is not compact admission.
    await emit({ ...geometry, hasHinge: false });
    expect(screen.queryByTestId('floating-modal-action-overlay')).toBeNull();
    await emit({
      ...geometry,
      hasHinge: false,
      navigationSide: undefined,
      navigationWidth: undefined,
      navigationFrame: undefined,
      attachedRailReceipt: undefined,
      dockedKeyboardFrame: undefined,
    });
    expect(screen.queryByTestId('diet-food-search-close-surface')).toBeNull();
    await fireEvent.press(screen.getByTestId('diet-food-search-close'));
    expect(close).toHaveBeenCalledTimes(4);
    // Equivalent dimensions do not make another window or a detached view the
    // owner of this sheet's retained observation.
    await emit({ ...geometry, hasHinge: true });
    expect(getRail()).toHaveProp('layoutMode', side);
    const retiredEscape = screen.getByTestId('diet-food-search-surface').props
      .onAccessibilityEscape;
    const sensor = screen.getByTestId('navigation-window-geometry-sensor', {
      includeHiddenElements: true,
    });
    await act(() => {
      sensor.props.onGeometryChange({
        nativeEvent: { windowDetached: firstWindow },
      });
      retiredEscape();
    });
    expect(close).toHaveBeenCalledTimes(4);
    expect(screen.queryByTestId('diet-food-search-close-surface')).toBeNull();
    await emit({
      ...geometry,
      hasHinge: undefined,
      hingeObservationPending: true,
      navigationFrame: undefined,
      navigationSide: undefined,
      attachedRailReceipt: undefined,
      windowObservationID: nextWindow,
    });
    expect(screen.queryByTestId('diet-food-search-close-surface')).toBeNull();
    // A short native contour in a replacement window never inherits this axis.
    await emit({
      ...geometry,
      hasHinge: true,
      windowObservationID: nextWindow,
      navigationFrame: { ...geometry.navigationFrame, height: 48 },
    });
    expect(screen.queryByTestId('diet-food-search-close-surface')).toBeNull();
    await emit({
      ...geometry,
      hasHinge: true,
      windowObservationID: nextWindow,
    });
    expect(getRail()).toHaveProp('layoutMode', side);
    await emit({
      ...geometry,
      windowObservationID: nextWindow,
      windowBounds: { x: 0, y: 0, width: 760, height: 880 },
      hasHinge: undefined,
      hingeObservationPending: true,
      navigationSide: undefined,
      navigationFrame: undefined,
      attachedRailReceipt: undefined,
    });
    expect(screen.queryByTestId('diet-food-search-close-surface')).toBeNull();
    await act(retiredEscape);
    expect(close).toHaveBeenCalledTimes(4);
    await fireEvent(
      screen.getByTestId('diet-food-search-surface'),
      'accessibilityEscape',
    );
    expect(close).toHaveBeenCalledTimes(5);
    await tree.unmount();
  },
);
