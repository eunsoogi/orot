import { reportShortRailMount } from '../../navigation/testSupport/reportShortRailMount';
import { observeModalCompactAfterDetach } from '../../layout/testSupport/modalCompactOwnerFixture';
import '../../../test-support/mocks/safeArea';
import {
  act,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react-native';
import {
  firstShortModal,
  modalWindowSensorID,
  tallModalPresenter,
} from '../../layout/testSupport/firstShortModalGeometryFixture';
import { mockMeasuredModalBody } from '../../layout/testSupport/measuredModalBodyFixture';
import { NavigationGeometryProvider } from '../../navigation/NavigationGeometryProvider';
import {
  PublicToolSourceSheet,
  type PublicToolSourceSheetState,
} from '../PublicToolSourceSheet';

const modalID = 'conversation-public-tool-source-sheet';
const actionID = 'public-tool-source-close';
const escapeID = 'public-tool-source-close-escape';
const choice = {
  title: 'Synthetic verified source',
  url: 'https://example.invalid/',
};

async function present(side: 'left' | 'right', fullWindow: boolean) {
  const close = jest.fn();
  const open = jest.fn();
  const surface = (state: PublicToolSourceSheetState | null) => (
    <NavigationGeometryProvider>
      {state && (
        <PublicToolSourceSheet
          state={state}
          destination="Synthetic source"
          close={close}
          open={open}
        />
      )}
    </NavigationGeometryProvider>
  );
  const ui = await render(surface(null));
  if (fullWindow) {
    const parent = screen.getByTestId(modalWindowSensorID, {
      includeHiddenElements: true,
    });
    await fireEvent(parent, 'geometryChange', {
      nativeEvent: tallModalPresenter(side),
    });
  }
  await ui.rerender(surface({ key: 'public-synthetic' }));
  const sheet = await screen.findByTestId(modalID);
  const sensor = within(sheet).getByTestId(modalWindowSensorID, {
    includeHiddenElements: true,
  });
  return { close, open, sheet, sensor, ui, surface };
}

it.each(['left', 'right'] as const)(
  'keeps the exact first short full-window %s source dismissible and preserves verified links',
  async side => {
    const native = mockMeasuredModalBody();
    try {
      const { close, open, sheet, sensor, ui, surface } = await present(
        side,
        true,
      );
      expect(sheet).toHaveProp('presentationStyle', 'overFullScreen');
      expect(sheet).toHaveProp('allowSwipeDismissal', false);
      const earlyTop = Boolean(screen.queryByTestId(actionID));

      native.hold();
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: firstShortModal(side),
      });
      expect(screen.queryByTestId(actionID)).toBeNull();
      expect(screen.queryByRole('link')).toBeNull();
      expect(screen.getAllByRole('header')).toHaveLength(1);
      await act(async () => native.release());
      const oldClose = screen.getByTestId(actionID);
      expect(oldClose).toBeEnabled();
      expect(oldClose).toHaveStyle({ width: 44, height: 44 });
      expect(screen.getByTestId(escapeID)).toHaveStyle({ bottom: 430 });
      const retainedPress = oldClose.props.onPress;
      expect(typeof retainedPress).toBe('function');

      // Even the same source ID's new body needs a current receipt. In the
      // interim neither a held old target nor an unopened URL is dispatched.
      native.hold();
      await ui.rerender(
        surface({ key: 'public-synthetic', choices: [choice] }),
      );
      expect(screen.queryByTestId(escapeID)).toBeNull();
      await act(async () => retainedPress());
      expect(close).not.toHaveBeenCalled();
      expect(open).not.toHaveBeenCalled();
      await act(async () => native.release());
      await fireEvent.press(screen.getByRole('link'));
      expect(open.mock.calls).toEqual([[choice]]);
      expect(close).not.toHaveBeenCalled();
      expect(screen.getAllByTestId(actionID)).toHaveLength(1);
      const { compact, detachedTop } = await observeModalCompactAfterDetach(
        sensor,
        firstShortModal(side).windowObservationID,
        () => screen.queryByTestId(actionID),
      );
      expect(close).not.toHaveBeenCalled();
      await fireEvent.press(compact);
      expect(close).toHaveBeenCalledTimes(1);
      expect({ earlyTop, detachedTop }).toEqual({
        earlyTop: false,
        detachedTop: false,
      });
      expect(native.count()).toBeGreaterThanOrEqual(2);
    } finally {
      native.restore();
    }
  },
);

it.each([true, false])(
  'preserves the contained presenter and never invents a Close in occupied space (full=%s)',
  async fullWindow => {
    const native = mockMeasuredModalBody();
    try {
      const { close, open, sheet, sensor } = await present('right', fullWindow);
      expect(sheet).toHaveProp(
        'presentationStyle',
        fullWindow ? 'overFullScreen' : 'pageSheet',
      );
      expect(sheet).toHaveProp('allowSwipeDismissal', !fullWindow);
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: firstShortModal('right', 98),
      });
      expect(screen.queryByTestId(escapeID)).toBeNull();
      if (!fullWindow) expect(native.count()).toBe(0);
      await fireEvent(sheet, 'requestClose');
      expect(close).toHaveBeenCalledTimes(1);
      expect(open).not.toHaveBeenCalled();
    } finally {
      native.restore();
    }
  },
);

it('keeps the admitted full-height same-owner Duo rail instead of adding another Close', async () => {
  const native = mockMeasuredModalBody();
  try {
    const { close, sensor } = await present('right', true);
    await fireEvent(sensor, 'geometryChange', {
      nativeEvent: tallModalPresenter(),
    });
    expect(native.count()).toBe(0);
    expect(screen.queryByTestId(escapeID)).toBeNull();
    expect(screen.getByTestId(actionID + '-surface')).toHaveProp(
      'layoutMode',
      'right',
    );
    expect(close).not.toHaveBeenCalled();
  } finally {
    native.restore();
  }
});

it.each(['first-short', 'tall-axis'] as const)(
  'retains one verified source dismiss action when a current %s rail mount is rejected and restored',
  async axis => {
    const native = mockMeasuredModalBody();
    const { close, ui, sheet, sensor } = await present('right', true);
    try {
      const tall = tallModalPresenter('right');
      const rail = () => screen.getByTestId(actionID + '-surface');
      await fireEvent(sensor, 'geometryChange', { nativeEvent: tall });
      const { railTopInset, railBottomInset } = rail().props;
      const top = railTopInset + railBottomInset + 46;
      const short =
        axis === 'first-short' ? firstShortModal('right', top) : tall;
      await fireEvent(sensor, 'geometryChange', {
        nativeEvent: {
          ...short,
          navigationFrame: {
            ...short.navigationFrame,
            y: Math.max(0, railTopInset - 2),
          },
          dockedKeyboardFrame: {
            x: tall.windowBounds.width / 2,
            y: top,
            width: tall.windowBounds.width / 2,
            height: tall.windowBounds.height - top,
          },
        },
      });
      expect(rail().props.scrollRailPlan.pages).toEqual([
        ['page:measured-modal-close'],
      ]);
      const report = (mounted: boolean, order: number) =>
        reportShortRailMount(rail(), mounted, order);
      await report(true, 1);
      expect(screen.queryByTestId(escapeID)).toBeNull();
      const title = screen.getByRole('header');
      await report(false, 2);
      const escape = within(screen.getByTestId(escapeID)).getByTestId(actionID);
      expect(screen.getByRole('header')).toBe(title);
      expect(
        within(sheet).queryByTestId('floating-modal-action-overlay'),
      ).toBeNull();
      await fireEvent.press(escape);
      expect(close).toHaveBeenCalledTimes(1);
      const staleEscape = escape.props.onPress;
      await report(true, 3);
      expect(screen.queryByTestId(escapeID)).toBeNull();
      staleEscape();
      expect(close).toHaveBeenCalledTimes(1);
      await fireEvent(rail(), 'action', {
        nativeEvent: {
          id: 'page:measured-modal-close',
          railActionOwner: rail().props.railActionOwner,
        },
      });
      expect(close).toHaveBeenCalledTimes(2);
    } finally {
      native.restore();
      await ui.unmount();
    }
  },
);
