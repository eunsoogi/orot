import type { HealthObservationPageLoader } from '@orot/storage';
import type { HealthMonthChartLoader } from '../src/healthkit/ownedHealthMonthChart';

type OpenRead = NonNullable<HealthMonthChartLoader['openOwnedRead']>;

/** Only the disposable fixture faults a completed physical read. Keep the
 * stock page loader, repository identity, protection proof and query intact. */
export function recordsMonthChartTimeoutFixture(
  page: HealthObservationPageLoader,
  report: (witness: string) => void,
): HealthObservationPageLoader {
  const chart: HealthMonthChartLoader | undefined = page.readMonthChart;
  const open = chart?.openOwnedRead;
  if (!chart || !open)
    throw new Error('Expected protected Records projections');

  let attempts = 0;
  let injected = 0;
  let returned = 0;
  let firstWindow: string | undefined;
  let sameWindow = true;
  const witness = () =>
    report(
      `attempts=${attempts};injected=${injected};returned=${returned};sameWindow=${sameWindow}`,
    );
  const openOwnedRead: OpenRead = async (...args) => {
    const [category, window] = args;
    const lease = await open.apply(chart, args);
    if (category !== 'steps' || !lease || typeof lease === 'symbol')
      return lease;
    return {
      ...lease,
      async read() {
        const attempt = ++attempts;
        const scope = JSON.stringify([
          window.fromInclusive,
          window.toInclusive,
        ]);
        firstWindow ??= scope;
        sameWindow &&= firstWindow === scope;
        witness();
        const result = await lease.read();
        if (attempt === 1) {
          // Exercise the same typed outcome as a real transport timeout, not a
          // fixture-owned clock or a substituted repository/projection.
          ++injected;
          witness();
          throw 'timeout';
        }
        ++returned;
        witness();
        return result;
      },
    };
  };
  return Object.assign(
    (...args: Parameters<HealthObservationPageLoader>) => page(...args),
    {
      readMonthChart: Object.assign(
        (...args: Parameters<HealthMonthChartLoader>) => chart(...args),
        { openOwnedRead },
      ),
    },
  );
}
