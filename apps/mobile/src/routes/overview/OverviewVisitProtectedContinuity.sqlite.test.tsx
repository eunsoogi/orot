import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { ReportActionButton } from '../../layout/ReportActionButton';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import {
  Mounted,
  create,
  fixture,
  upcoming,
} from './testSupport/overviewVisitContinuityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');

for (const retire of [
  'route ABA',
  'source deleted',
  'route replaced',
  'visit changed',
] as const) {
  test(`settled Visit data survives ordinary return without rechecking protection; after ${retire} only a real visit change removes it`, async () => {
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
    let completeRead: (() => void) | undefined;
    try {
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
      const marker = 'inline-visit-select-0';
      const surfaceId = 'overview-visit-snapshot-surface';
      const originalQuestion = await screen.findByTestId(marker);
      const retained = screen.getByTestId(surfaceId);
      // Capture the exact handler from the rendered ReportActionButton before its
      // private subtree unmounts. The test renderer exposes host queries only.
      const regen = screen.getByTestId(
        'overview-artifact-visit-questions-create',
      );
      let fiber = regen.unstable_fiber;
      while (fiber && fiber.type !== ReportActionButton) fiber = fiber.return;
      const staleAction: unknown = fiber?.memoizedProps?.onPress;
      if (typeof staleAction !== 'function')
        throw new Error('Rendered Visit regenerate action was not captured.');
      const reads = f.loadAppointment.mock.calls.length;
      const checks = f.confirmProtection.mock.calls.length;
      await move('background');
      expect(screen.getByTestId(marker)).toBe(originalQuestion);
      expect(retained.props.pointerEvents).toBeUndefined();
      expect(retained.props.accessibilityElementsHidden).toBeUndefined();
      expect(
        screen.getByTestId('overview-visit-snapshot-content', {
          includeHiddenElements: true,
        }).props.accessibilityElementsHidden,
      ).toBeUndefined();
      await move('active');
      expect(f.confirmProtection).toHaveBeenCalledTimes(checks);
      expect(
        screen.getByTestId(surfaceId, { includeHiddenElements: true }),
      ).toBe(retained);
      expect(screen.getByTestId(marker)).toBe(originalQuestion);
      expect(f.loadAppointment).toHaveBeenCalledTimes(reads);
      // Even an already captured callback cannot act after its action lifetime has ended.
      await act(async () => staleAction());
      expect(f.prepare).toHaveBeenCalledTimes(1);

      expect(screen.getByTestId(marker)).toBe(originalQuestion);
      expect(f.loadAppointment).toHaveBeenCalledTimes(reads);
      expect(screen.getByTestId(surfaceId)).toBe(retained);
      expect(retained.props.pointerEvents).toBeUndefined();
      await move('background');
      await move('active');
      expect(f.confirmProtection).toHaveBeenCalledTimes(checks);
      const newRead = new Promise<void>(resolve => {
        completeRead = resolve;
      });
      f.loadAppointment.mockImplementation(async () => {
        await newRead;
        return null;
      });
      if (retire === 'route ABA') {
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
      if (retire === 'visit changed') {
        // The generated turn belongs to the old visit; it is not shown for another.
        expect(
          screen.queryByTestId(marker, { includeHiddenElements: true }),
        ).toBeNull();
      } else {
        // Navigation churn and a deletion that leaves every cited source in
        // place keep the in-memory turn without an appointment read.
        expect(screen.getByTestId(marker)).toBeVisible();
        expect(f.loadAppointment).toHaveBeenCalledTimes(reads);
      }
    } finally {
      completeRead?.();
      await view.unmount();
      if (original) appState.mockImplementation(original);
      else appState.mockRestore();
      AppState.currentState = previous;
      f.close();
    }
  });
}
