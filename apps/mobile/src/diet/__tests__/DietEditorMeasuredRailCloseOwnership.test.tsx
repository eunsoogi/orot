import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import { TextInput } from 'react-native';
import * as native from '../../layout/measureModalScrollCloseFrames';
import {
  tallModalPresenter,
  firstShortModal,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import { DietEditorSheetSurface } from '../DietEditorSheetSurface';

test('a retained 46pt actual rail and a beside-rail free slot admit exactly one Close', async () => {
  const close = jest.fn();
  const tall = tallModalPresenter('right');
  const { width, height } = tall.windowBounds;
  const nativeLayout = jest
    .spyOn(native, 'measureModalInlineCloseFrames')
    .mockImplementation((root, body, heading, receive) => {
      expect(root).toBeTruthy();
      expect(body).toBe(heading);
      // Actual centered maximum-560pt editor lane with the physical trailing rail.
      const lane = { x: 124, y: 34, width: 560, height: height - 50 };
      receive({
        rootSize: { width, height },
        clip: lane,
        content: lane,
        leading: lane,
      });
    });
  const tree = await render(
    <DietEditorSheetSurface
      glassClose
      cancelTestID="owned-close"
      onCancel={close}
      testID="owned-editor"
    >
      <TextInput testID="owned-editor-input" />
    </DietEditorSheetSurface>,
  );
  const emit = (nativeEvent: object) =>
    fireEvent(
      screen.getByTestId('navigation-window-geometry-sensor', {
        includeHiddenElements: true,
      }),
      'geometryChange',
      { nativeEvent },
    );
  try {
    await fireEvent(screen.getByTestId('owned-editor-stage'), 'layout', {
      nativeEvent: { layout: tall.windowBounds },
    });
    await emit(tall);
    const rail = () => screen.getByTestId('owned-close-surface');
    expect(rail()).toHaveProp('layoutMode', 'right');
    const { railTopInset, railBottomInset } = rail().props;
    const keyboardTop = railTopInset + railBottomInset + 46;
    const short = firstShortModal('right', keyboardTop);
    await emit({
      ...short,
      navigationFrame: {
        ...short.navigationFrame,
        y: Math.max(0, railTopInset - 2),
      },
      dockedKeyboardFrame: {
        x: width / 2,
        y: keyboardTop,
        width: width / 2,
        height: height - keyboardTop,
      },
    });
    expect(rail().props.scrollRailPlan).toMatchObject({
      clip: { height: 46 },
      pages: [['page:close-food-search']],
    });
    expect(screen.getByTestId('owned-editor-input')).toBeVisible();
    expect(screen.getAllByTestId('owned-close')).toHaveLength(1);
    expect(screen.queryByTestId('owned-close-short-safe-slot')).toBeNull();
    const mount = (mounted: boolean, order: number) =>
      reportShortRailMount(rail(), mounted, order);
    await mount(true, 1);
    await fireEvent(rail(), 'action', {
      nativeEvent: {
        id: 'page:close-food-search',
        railActionOwner: rail().props.railActionOwner,
      },
    });
    expect(close).toHaveBeenCalledTimes(1);
    await mount(false, 2);
    const rejectedEscape = screen.getByTestId('owned-close-short-safe-slot');
    const rejectedClose = within(rejectedEscape).getByTestId('owned-close');
    await fireEvent.press(rejectedClose);
    expect(close).toHaveBeenCalledTimes(2);
    const staleEscape = rejectedClose.props.onPress;
    await mount(true, 3);
    expect(screen.queryByTestId('owned-close-short-safe-slot')).toBeNull();
    staleEscape();
    expect(close).toHaveBeenCalledTimes(2);
    const { onAction: stale, railActionOwner } = rail().props;
    const noFitTop = keyboardTop - 4;
    await emit({
      ...short,
      attachedRailReceipt: '22486980-d496-40a3-86e8-4cfe1674a467',
      navigationFrame: {
        ...short.navigationFrame,
        y: Math.max(0, railTopInset - 6),
      },
      dockedKeyboardFrame: {
        x: width / 2,
        y: noFitTop,
        width: width / 2,
        height: height - noFitTop,
      },
    });
    expect(rail().props.scrollRailPlan).toBeUndefined();
    expect(rail().props.actions).toEqual([]);
    const escape = screen.getByTestId('owned-close-short-safe-slot');
    expect(screen.getAllByTestId('owned-close')).toHaveLength(1);
    expect(nativeLayout).toHaveBeenCalled();
    await act(async () =>
      stale({ nativeEvent: { id: 'page:close-food-search', railActionOwner } }),
    );
    expect(close).toHaveBeenCalledTimes(2);
    await fireEvent.press(within(escape).getByTestId('owned-close'));
    expect(close).toHaveBeenCalledTimes(3);
  } finally {
    nativeLayout.mockRestore();
    await tree.unmount();
  }
});
