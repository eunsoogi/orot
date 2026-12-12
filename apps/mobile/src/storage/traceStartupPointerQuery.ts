import {
  beginColdOverviewSpan,
  coldOverviewTraceIsOpen,
} from '../appEntry/coldOverviewTrace';
import { traceSynchronousDatabaseRead } from './databaseContentionTrace';

const stages = {
  catalog: ['pointerCatalogQueue', 'pointerCatalogExecute'],
  session: ['pointerSessionQueue', 'pointerSessionExecute'],
} as const;

/** Split shared JS admission from the admitted bridge promise. The latter can
 * include native scheduling and is not necessarily SQLite execution alone. */
export function traceStartupPointerQuery<T>(
  kind: keyof typeof stages,
  signal: AbortSignal,
  work: () => Promise<T>,
): Promise<T> {
  if (!coldOverviewTraceIsOpen() || signal.aborted) return work();
  const [queue, admitted] = stages[kind];
  let queued: ReturnType<typeof beginColdOverviewSpan>;
  let executing: ReturnType<typeof beginColdOverviewSpan>;
  return traceSynchronousDatabaseRead(work, phase => {
    if (phase === 'queued') {
      queued = beginColdOverviewSpan('savedReports', queue);
    } else if (phase === 'started') {
      queued?.(signal.aborted ? 'discarded' : 'completed');
      queued = undefined;
      if (!signal.aborted)
        executing = beginColdOverviewSpan('savedReports', admitted);
    } else {
      const outcome = signal.aborted
        ? 'discarded'
        : phase === 'failed'
          ? 'failed'
          : 'completed';
      queued?.(outcome);
      executing?.(outcome);
      queued = undefined;
      executing = undefined;
    }
  });
}
