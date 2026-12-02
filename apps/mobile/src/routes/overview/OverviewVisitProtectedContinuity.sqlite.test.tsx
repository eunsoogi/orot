import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, View as MockView, type AppStateStatus } from 'react-native';
import { AppButton } from '../../layout/AppButton';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  Mounted,
  create,
  fixture,
  upcoming,
} from './testSupport/overviewVisitContinuityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock(
  '../../appointmentReminders/AppointmentPreparationSnapshotSurface',
  () => ({
    hasAppointmentPreparationSnapshotSurface: true,
    // Native containment and synchronous cover are independently implemented by UIKit.
    AppointmentPreparationSnapshotSurface: ({
      children,
      ...props
    }: React.ComponentProps<typeof MockView>) => (
      <MockView {...props}>{children}</MockView>
    ),
  }),
);

for (const retire of [
  'native lock',
  'native localized',
  'native detached',
  'route ABA',
  'source deleted',
  'route replaced',
  'visit changed',
] as const) {
  test(`settled Visit data survives an ordinary reproof without private paint; ${retire} retires the exact display`, async () => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    const appListeners = new Set<(phase: AppStateStatus) => void>();
    const original = jest
      .mocked(AppState.addEventListener)
      .getMockImplementation();
    const appState = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((event, listener) => {
        if (event === 'change') appListeners.add(listener);
        return { remove: () => appListeners.delete(listener) };
      });
    const f = await fixture();
    const move = (phase: 'active' | 'background') =>
      act(async () => {
        AppState.currentState = phase;
        for (const listener of appListeners) listener(phase);
        f.phase();
      });
    let sameRoute = true;
    const routeListeners = new Set<() => void>();
    const current = {
      isCurrent: () => sameRoute,
      subscribe: (listener: () => void) => {
        routeListeners.add(listener);
        return () => {
          routeListeners.delete(listener);
        };
      },
    };
    const view = await render(<Mounted {...f.props} ownership={current} />);
    let affirm: ((positive: boolean) => void) | undefined;
    let completeRead: (() => void) | undefined;
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
      const marker = 'inline-visit-select-0';
      const surfaceId = 'overview-visit-snapshot-surface';
      const originalQuestion = await screen.findByTestId(marker);
      const retained = screen.getByTestId(surfaceId);
      // Capture the exact handler from the rendered AppButton before its
      // private subtree unmounts. The test renderer exposes host queries only.
      const regen = screen.getByTestId('inline-visit-regenerate');
      let fiber = regen.unstable_fiber;
      while (fiber && fiber.type !== AppButton) fiber = fiber.return;
      const staleAction: unknown = fiber?.memoizedProps?.onPress;
      if (typeof staleAction !== 'function')
        throw new Error('Rendered Visit regenerate action was not captured.');
      const reads = f.loadAppointment.mock.calls.length;
      await move('background');
      expect(
        screen.queryByTestId(marker, { includeHiddenElements: true }),
      ).toBeNull();
      expect(retained.props.pointerEvents).toBe('none');
      expect(retained.props.accessibilityElementsHidden).toBeUndefined();
      expect(
        screen.getByTestId('overview-visit-snapshot-content', {
          includeHiddenElements: true,
        }).props.accessibilityElementsHidden,
      ).toBe(true);
      f.confirmProtection.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            affirm = resolve;
          }),
      );
      await move('active');
      expect(affirm).toBeDefined();
      expect(
        screen.getByTestId(surfaceId, { includeHiddenElements: true }),
      ).toBe(retained);
      expect(
        screen.queryByTestId(marker, { includeHiddenElements: true }),
      ).toBeNull();
      expect(f.loadAppointment).toHaveBeenCalledTimes(reads);
      // Even an already captured callback cannot act while the private body is hidden.
      await act(async () => staleAction());
      expect(f.prepare).toHaveBeenCalledTimes(1);

      await act(async () => affirm?.(true));
      expect(screen.getByTestId(marker)).not.toBe(originalQuestion);
      expect(f.loadAppointment).toHaveBeenCalledTimes(reads);
      expect(screen.getByTestId(surfaceId)).toBe(retained);
      expect(retained.props.pointerEvents).toBe('auto');
      await move('background');
      f.confirmProtection.mockImplementationOnce(
        () =>
          new Promise(resolve => {
            affirm = resolve;
          }),
      );
      await move('active');
      const newRead = new Promise<void>(resolve => {
        completeRead = resolve;
      });
      f.loadAppointment.mockImplementation(async () => {
        await newRead;
        return null;
      });
      if (retire === 'native lock') {
        await act(async () => f.protect(false));
      } else if (
        retire === 'native localized' ||
        retire === 'native detached'
      ) {
        await act(async () => {
          retained.props[
            retire === 'native localized' ? 'onLocalized' : 'onDetached'
          ](19);
        });
      } else if (retire === 'route ABA') {
        await act(async () => {
          sameRoute = false;
          for (const listener of routeListeners) listener();
          sameRoute = true;
          for (const listener of routeListeners) listener();
        });
      } else if (retire === 'source deleted') {
        await act(async () => notifyLocalSourceDeleted());
      } else if (retire === 'route replaced') {
        await view.rerender(
          <Mounted {...f.props} ownership={{ ...current }} />,
        );
      } else {
        await view.rerender(
          <Mounted
            {...f.props}
            ownership={current}
            appointment={{ ...upcoming, id: 'replacement' }}
          />,
        );
      }
      expect(
        screen.queryByTestId(surfaceId, { includeHiddenElements: true }),
      ).toBeNull();
      expect(
        screen.queryByTestId(marker, { includeHiddenElements: true }),
      ).toBeNull();
      await act(async () => affirm?.(true));
      expect(
        screen.queryByTestId(marker, { includeHiddenElements: true }),
      ).toBeNull();
    } finally {
      completeRead?.();
      await act(async () => affirm?.(false));
      await view.unmount();
      if (original) appState.mockImplementation(original);
      else appState.mockRestore();
      AppState.currentState = previous;
      f.close();
    }
  });
}
