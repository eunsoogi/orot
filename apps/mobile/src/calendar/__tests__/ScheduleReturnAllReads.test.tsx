import { phases } from '../testSupport/schedulePhases';
import { act, render, waitFor } from '@testing-library/react-native';
import {
  fixture,
  syntheticOwner,
} from '../testSupport/scheduleTimelineWindowTestFixture';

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

it.each(['current', 'compatibility'])(
  'counts all settled schedule return reads: %s',
  async mode => {
    const setPhase = phases();
    const f = fixture();
    const state = { access: 'fullAccess' as const, generation: 'same' };
    const source = jest.fn(async () => state);
    if (mode === 'current') {
      Object.assign(f.range, { readEventSourceState: source });
      f.upcoming.mockResolvedValue({ ...f.retained, sourceState: state });
    }
    const view = await render(<f.Fixture />);
    try {
      await started(f);
      await waitFor(() =>
        expect(f.native().presentation).toContain('Synthetic appointment'),
      );
      const start = [
        source.mock.calls.length,
        f.upcoming.mock.calls.length,
        f.range.listScheduleEventsInRange.mock.calls.length,
      ];
      await act(() => setPhase('inactive'));
      await act(() => setPhase('background'));
      await act(() => setPhase('active'));
      const end = [
        source.mock.calls.length,
        f.upcoming.mock.calls.length,
        f.range.listScheduleEventsInRange.mock.calls.length,
      ];
      const delta = end.map((value, i) => value - start[i]);
      expect(delta).toEqual([0, 0, 0]);
    } finally {
      await view.unmount();
      f.owner.stop();
    }
  },
);
