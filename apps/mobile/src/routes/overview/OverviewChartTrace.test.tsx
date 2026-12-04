import { act, render } from '@testing-library/react-native';
import {
  observeColdOverview,
  observeColdOverviewForTest,
} from '../../appEntry/coldOverviewTrace';
import { collectStartupOverviewReceipts } from '../../appEntry/collectStartupOverviewReceipts';
import {
  StartupOverviewViewReceipts,
  useStartupOverviewGroupReceipt,
} from '../../appEntry/StartupOverviewViewReceipts';
import { useOverviewDisplayState } from './useOverviewDisplayState';

function deferredRead() {
  let resolve!: () => void;
  const ready = new Promise<void>(done => {
    resolve = done;
  });
  return { ready, resolve };
}

test('only the accepted overlapping chart read is attributed to publication and React commit', async () => {
  const first = deferredRead();
  const second = deferredRead();
  const write = jest.fn();
  const stop = observeColdOverviewForTest(write, () => 100);
  const collector = collectStartupOverviewReceipts(jest.fn());
  const activeRead = { current: undefined };
  let start!: (read: Promise<void>, signal: AbortSignal) => Promise<string>;
  function Chart() {
    const chart = useOverviewDisplayState(activeRead, true);
    useStartupOverviewGroupReceipt(
      'ordinary',
      chart.state === 'ready' ? 'verified-empty' : undefined,
      chart.traceAttempt,
    );
    start = (read, signal) =>
      observeColdOverview(
        'ordinary',
        'read',
        async attempt => {
          await read;
          if (signal.aborted) return 'discarded' as const;
          chart.publishChart(
            {
              selection: ['sleep'],
              chart: { metrics: {}, quantityTruncated: false },
            },
            0,
            undefined,
            attempt,
          );
          return 'completed' as const;
        },
        value => value,
      );
    return null;
  }
  const view = await render(
    <StartupOverviewViewReceipts.Provider value={collector}>
      <Chart />
    </StartupOverviewViewReceipts.Provider>,
  );
  try {
    const obsolete = new AbortController();
    const lost = start(first.ready, obsolete.signal);
    const won = start(second.ready, new AbortController().signal);
    await act(async () => {
      second.resolve();
      expect(await won).toBe('completed');
    });
    obsolete.abort();
    first.resolve();
    expect(await lost).toBe('discarded');
    expect(
      write.mock.calls.map(([{ stage, outcome, attempt }]) => [
        stage,
        outcome,
        attempt,
      ]),
    ).toEqual([
      ['read', 'started', 1],
      ['read', 'started', 2],
      ['publication', 'completed', 2],
      ['read', 'completed', 2],
      ['commit', 'verified-empty', 2],
      ['read', 'discarded', 1],
    ]);
  } finally {
    await view.unmount();
    stop();
  }
});
