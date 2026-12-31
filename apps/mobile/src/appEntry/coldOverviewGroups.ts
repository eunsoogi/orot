import type { HealthContextTrace } from '../healthEvidence/healthContext/trace';
import {
  beginColdOverviewSpan,
  observeColdOverview,
} from './coldOverviewTrace';
import type { ColdOverviewStage } from './coldOverviewTraceNames';

/** Time one group of statements of the first display's stored read. */
export const observeColdOverviewGroup = <T>(
  group: ColdOverviewStage,
  read: () => Promise<T>,
) => observeColdOverview('ordinary', group, () => read());

/** The chart report reads its two groups itself and names them to a trace. */
export function traceColdOverviewChart(): HealthContextTrace {
  let finish: ReturnType<typeof beginColdOverviewSpan>;
  return (phase, status) => {
    if (phase !== 'quantities' && phase !== 'sleep') return;
    if (status === 'completed') finish?.('completed');
    else
      finish = beginColdOverviewSpan(
        'ordinary',
        phase === 'sleep' ? 'sleep' : 'dailyTotals',
      );
  };
}
