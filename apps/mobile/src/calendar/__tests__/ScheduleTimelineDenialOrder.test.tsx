import { act, render, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import {
  date,
  deferred,
  fixture,
  syntheticOwner,
} from '../testSupport/scheduleTimelineWindowTestFixture';

const previousPhase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = previousPhase;
  jest.restoreAllMocks();
});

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

it.each([
  'bridge rejects',
  'current denial',
  'new read confirmed access before the old denial arrived',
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
    const gate = deferred<boolean | 'denied'>();
    f.range.areScheduleTimelineSourceReceiptsCurrent.mockReturnValueOnce(
      gate.promise,
    );
    const authority = f.owner.getSnapshot().timelineAuthority!;
    const first = authority.getSnapshot();
    const beforeReads = f.range.listScheduleEventsInRange.mock.calls.length;
    await act(() => host.onEventPress({ revision, date, token: '1' }));
    expect(
      f.range.areScheduleTimelineSourceReceiptsCurrent,
    ).toHaveBeenCalledTimes(1);
    if (mode.startsWith('new read')) {
      await act(() => f.change());
      await waitFor(() =>
        expect(
          f.range.listScheduleEventsInRange.mock.calls.length,
        ).toBeGreaterThan(beforeReads),
      );
      expect(authority.getSnapshot()).not.toBe(first);
      expect(authority.getSnapshot()).not.toBeNull();
      expect(f.owner.getSnapshot().access).toBe('fullAccess');
      expect(f.native().presentation).toContain('Synthetic appointment');
    }
    await act(() =>
      mode === 'bridge rejects'
        ? gate.reject(new Error('temporary'))
        : gate.resolve('denied'),
    );
    expect(view.queryByTestId('schedule-event-sheet')).toBeNull();
    if (mode === 'current denial') {
      expect(f.native().presentation).not.toContain('Synthetic appointment');
    } else {
      expect(f.native().presentation).toContain('Synthetic appointment');
      if (mode === 'bridge rejects') {
        expect(f.range.listScheduleEventsInRange.mock.calls.length).toBe(
          beforeReads,
        );
        await act(() => host.onEventPress({ revision, date, token: '1' }));
        expect(view.queryByTestId('schedule-event-sheet')).not.toBeNull();
      }
    }
  } finally {
    await view.unmount();
    f.owner.stop();
  }
});
