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
  ['denied', false],
  [false, true],
] as const)(
  'a tap whose native check answers %s keeps rows: %s and opens no sheet',
  async (verdict, kept) => {
    const f = fixture();
    const view = await render(<f.Fixture />);
    try {
      await started(f);
      await waitFor(() =>
        expect(f.native().presentation).toContain('Synthetic appointment'),
      );
      const host = f.native();
      const { revision } = JSON.parse(host.presentation);
      const gate = deferred<boolean | 'denied'>();
      f.range.areScheduleTimelineSourceReceiptsCurrent.mockReturnValueOnce(
        gate.promise,
      );
      await act(() => host.onEventPress({ revision, date, token: '1' }));
      expect(
        f.range.areScheduleTimelineSourceReceiptsCurrent,
      ).toHaveBeenCalledTimes(1);
      // Access is revoked (or the receipts went stale) during the async check.
      await act(() => gate.resolve(verdict));
      expect(view.queryByTestId('schedule-event-sheet')).toBeNull();
      if (kept)
        expect(f.native().presentation).toContain('Synthetic appointment');
      else
        expect(f.native().presentation).not.toContain('Synthetic appointment');
    } finally {
      await view.unmount();
      f.owner.stop();
    }
  },
);
