import { act, render, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import {
  date,
  deferred,
  fixture,
  syntheticOwner,
} from '../scheduleTimelineWindowTestFixture';

const previousPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = previousPhase;
  jest.restoreAllMocks();
});

function phases() {
  const listeners = new Set<(state: AppStateStatus) => void>();
  jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((kind, listener) => {
      if (kind === 'change') listeners.add(listener);
      return {
        remove: () => {
          listeners.delete(listener);
        },
      };
    });
  return (phase: AppStateStatus) => {
    AppState.currentState = phase;
    for (const notify of [...listeners]) notify(phase);
  };
}

async function started(f: ReturnType<typeof fixture>) {
  await act(f.owner.start);
  await act(() => {
    const host = f.native();
    host.onSourceReady({
      sessionRevision: host.sessionRevision,
      sourceOwner: syntheticOwner('settled-source'),
    });
  });
}

it('parks the exact admitted events and viewport across a normal return without re-reading the range or reproving protection', async () => {
  const setPhase = phases();
  const f = fixture();
  const view = await render(<f.Fixture />);
  await started(f);
  await waitFor(() =>
    expect(f.native().presentation).toContain('Synthetic appointment'),
  );
  const earlier = f.native();
  const { revision } = JSON.parse(earlier.presentation);
  const intent = { revision, date, token: '1' };
  const held = deferred<boolean>();
  f.range.areScheduleTimelineSourceReceiptsCurrent.mockReturnValueOnce(
    held.promise,
  );
  await act(() => earlier.onEventPress(intent)); // Actual native proof underway.
  const ranges = f.range.listScheduleEventsInRange;
  expect(ranges).toHaveBeenCalledTimes(3);
  // The first range read asks no app-side protection sample.
  expect(f.protectionProbe).not.toHaveBeenCalled();

  await act(() => setPhase('inactive'));
  expect(f.native().presentation).toBe(earlier.presentation);
  expect(f.native().active).toBe(true);
  await act(() => setPhase('background'));
  await act(() => earlier.onEventPress(intent));
  expect(
    f.range.areScheduleTimelineSourceReceiptsCurrent,
  ).toHaveBeenCalledTimes(1);
  expect(f.native().presentation).toBe(earlier.presentation);

  await act(() => setPhase('active'));
  await act(() => held.resolve(true));
  expect(f.native().sessionRevision).toBe(earlier.sessionRevision);
  expect(f.native().presentation).toBe(earlier.presentation);
  expect(ranges).toHaveBeenCalledTimes(3);
  expect(f.protectionProbe).not.toHaveBeenCalled();
  expect(view.queryByTestId('schedule-event-sheet')).toBeNull();

  await act(() => f.native().onEventPress(intent));
  expect(view.getByTestId('schedule-event-sheet')).toBeVisible();
  await view.unmount();
  f.owner.stop();
});

it('aborts a never-admitted first range before pause and waits until foreground to reacquire it', async () => {
  const setPhase = phases();
  const f = fixture();
  const view = await render(<f.Fixture />);
  const held = deferred<Awaited<ReturnType<typeof f.query>>>();
  const read = f.range.listScheduleEventsInRange;
  read.mockImplementationOnce(() => held.promise);
  await started(f);
  const earlier = f.native();
  const call = read.mock.calls[0];
  expect(read).toHaveBeenCalledTimes(3);
  await act(() => setPhase('inactive'));
  await act(async () => held.resolve(await f.query(...call)));
  expect(f.native().presentation).toBe('');
  expect(read).toHaveBeenCalledTimes(3);
  await act(() => setPhase('active'));
  await waitFor(() =>
    expect(f.native().presentation).toContain('Synthetic appointment'),
  );
  expect(read).toHaveBeenCalledTimes(6);
  expect(f.native().sessionRevision).toBe(earlier.sessionRevision);
  await view.unmount();
  f.owner.stop();
});

it.each(['lock', 'calendar-change'] as const)(
  'a parked packet on %s: lock keeps it, a real calendar change clears it, without background range calls',
  async reason => {
    const setPhase = phases();
    const f = fixture();
    const view = await render(<f.Fixture />).catch(error => {
      if (error instanceof AggregateError) throw error.errors[0];
      throw error;
    });
    await started(f);
    await waitFor(() =>
      expect(f.native().presentation).toContain('Synthetic appointment'),
    );
    const old = f.native();
    await act(() => setPhase('background'));
    expect(f.native().presentation).toBe(old.presentation);
    await act(() => (reason === 'lock' ? f.protectedData(false) : f.change()));
    expect(f.native().presentation).toBe(
      reason === 'lock' ? old.presentation : '',
    );
    expect(f.range.listScheduleEventsInRange).toHaveBeenCalledTimes(3);
    if (reason === 'lock') {
      // Lock is not a deletion: the same session and rows return unchanged.
      await act(() => setPhase('active'));
      expect(f.native().presentation).toBe(old.presentation);
      expect(f.native().sessionRevision).toBe(old.sessionRevision);
      expect(f.range.listScheduleEventsInRange).toHaveBeenCalledTimes(3);
    }
    await view.unmount();
    f.owner.stop();
  },
);

it('clears previously parked events when an EventKit change reports Calendar access revoked', async () => {
  const setPhase = phases();
  const f = fixture();
  const view = await render(<f.Fixture />);
  await started(f);
  await waitFor(() =>
    expect(f.native().presentation).toContain('Synthetic appointment'),
  );
  const previous = f.native().presentation;
  await act(() => setPhase('background'));
  expect(f.native().presentation).toBe(previous);
  // An unchanged return reads nothing; the revocation arrives as a real
  // EventKit change notification and clears the parked rows.
  await act(() => setPhase('active'));
  expect(f.native().presentation).toBe(previous);
  f.upcoming.mockResolvedValueOnce({ access: 'denied', events: [] });
  await act(() => f.change());
  await waitFor(() => expect(f.native().presentation).toBe(''));
  expect(f.range.listScheduleEventsInRange).toHaveBeenCalledTimes(3);
  await view.unmount();
  f.owner.stop();
});
