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

it('keeps the painted generation and retires only the read token on routine return', async () => {
  const phase = phases();
  const f = fixture();
  const view = await render(<f.Fixture />);
  try {
    await started(f);
    await waitFor(() =>
      expect(f.native().presentation).toContain('Synthetic appointment'),
    );
    const a = f.owner.getSnapshot().timelineAuthority!;
    const owner = a.getSnapshot();
    const reading = a.captureRead();
    const before = f.native().presentation;
    const reads = [
      f.upcoming.mock.calls.length,
      f.range.listScheduleEventsInRange.mock.calls.length,
    ];
    expect(reading()).toBe(true);
    await act(() => phase('inactive'));
    await act(() => phase('active'));
    expect(a.getSnapshot()).toBe(owner);
    expect(f.native().presentation).toBe(before);
    expect(reading()).toBe(false);
    expect([
      f.upcoming.mock.calls.length,
      f.range.listScheduleEventsInRange.mock.calls.length,
    ]).toEqual(reads);
  } finally {
    await view.unmount();
    f.owner.stop();
  }
});

it.each([
  'replacement full',
  'replacement denied',
  'change then denial',
  'denial then change',
])('%s', async mode => {
  const f = fixture();
  const view = await render(<f.Fixture />);
  try {
    await started(f);
    await waitFor(() =>
      expect(f.native().presentation).toContain('Synthetic appointment'),
    );
    const host = f.native();
    const revision = JSON.parse(host.presentation).revision;
    const authority = f.owner.getSnapshot().timelineAuthority!;
    const initial = authority.getSnapshot();
    const gate = deferred<boolean | 'denied'>();
    f.range.areScheduleTimelineSourceReceiptsCurrent.mockReturnValueOnce(
      gate.promise,
    );
    await act(() => host.onEventPress({ revision, date, token: '1' }));
    expect(
      f.range.areScheduleTimelineSourceReceiptsCurrent,
    ).toHaveBeenCalledTimes(1);
    if (mode.startsWith('replacement')) {
      const nextOwner = syntheticOwner('replacement');
      if (mode === 'replacement denied')
        f.range.listScheduleEventsInRange.mockRejectedValue(
          new Error('schedule access unavailable'),
        );
      await act(() =>
        host.onSourceReady({
          sessionRevision: host.sessionRevision,
          sourceOwner: nextOwner,
        }),
      );
      await waitFor(() =>
        expect(
          f.range.listScheduleEventsInRange.mock.calls.some(
            c => c[2] === nextOwner,
          ),
        ).toBe(true),
      );
      expect(authority.getSnapshot()).toBe(initial);
      await act(() => gate.resolve('denied'));
      if (mode === 'replacement full')
        expect(f.native().presentation).toContain('Synthetic appointment');
      else
        expect(f.native().presentation).not.toContain('Synthetic appointment');
    } else {
      f.upcoming.mockResolvedValueOnce({ access: 'denied', events: [] });
      if (mode === 'change then denial') {
        await act(() => f.change());
        await act(() => gate.resolve('denied'));
      } else {
        await act(() => gate.resolve('denied'));
        await act(() => f.change());
      }
      expect(f.owner.getSnapshot().access).toBe('denied');
      expect(authority.getSnapshot()).toBeNull();
      expect(f.native().presentation).not.toContain('Synthetic appointment');
    }
    expect(view.queryByTestId('schedule-event-sheet')).toBeNull();
  } finally {
    await view.unmount();
    f.owner.stop();
  }
});

it('a tap denial after a routine return withdraws the same painted rows', async () => {
  const phase = phases();
  const f = fixture();
  const view = await render(<f.Fixture />);
  try {
    await started(f);
    await waitFor(() =>
      expect(f.native().presentation).toContain('Synthetic appointment'),
    );
    const authority = f.owner.getSnapshot().timelineAuthority!;
    const painted = authority.getSnapshot();
    const reads = f.range.listScheduleEventsInRange.mock.calls.length;
    const gate = deferred<boolean | 'denied'>();
    f.range.areScheduleTimelineSourceReceiptsCurrent.mockReturnValueOnce(
      gate.promise,
    );
    const host = f.native();
    const revision = JSON.parse(host.presentation).revision;
    await act(() => host.onEventPress({ revision, date, token: '1' }));
    // Routine inactive/return while the reply is pending: same painted rows,
    // no new read, only the read token is retired.
    await act(() => phase('inactive'));
    await act(() => phase('active'));
    expect(authority.getSnapshot()).toBe(painted);
    expect(f.range.listScheduleEventsInRange.mock.calls.length).toBe(reads);
    await act(() => gate.resolve('denied'));
    expect(authority.getSnapshot()).toBeNull();
    expect(f.native().presentation).not.toContain('Synthetic appointment');
    expect(view.queryByTestId('schedule-event-sheet')).toBeNull();
  } finally {
    await view.unmount();
    f.owner.stop();
  }
});
