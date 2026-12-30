import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { traceHealthContextScheduler, type HealthContextTrace } from './trace';
import type { HealthContextReport } from './types';

export function sameGeneration(
  left: { mutationGeneration: number; deletionGeneration: number },
  right: { mutationGeneration: number; deletionGeneration: number },
) {
  return (
    left.mutationGeneration === right.mutationGeneration &&
    left.deletionGeneration === right.deletionGeneration
  );
}

/** One transaction. A rolled-back read throws before anything is published. A
 * save during the read does not refuse it: each report keeps the generation it
 * was read at, so a cached one is not taken for a later state. */
export async function readCommittedReports(
  database: SqlDatabase,
  calculate: (tx: SqlExecutor) => Promise<readonly HealthContextReport[]>,
  signal?: AbortSignal,
  trace?: HealthContextTrace,
) {
  let reports: readonly HealthContextReport[] | undefined;
  let failure: { error: unknown } | undefined;
  // The native adapter queues transactions; distinguish that wait from the report queries.
  trace?.('transaction_wait', 'started');
  const stopProbe = traceHealthContextScheduler(trace);
  try {
    await database.transaction(async tx => {
      stopProbe();
      trace?.('transaction_wait', 'completed');
      try {
        reports = await calculate(tx);
        if (signal?.aborted) throw new Error('Health context was cancelled.');
      } catch (error) {
        // These queries are read-only. Report the failure after commit so a
        // same-connection write interleaved by the native adapter is not undone.
        failure = { error };
      }
    });
  } finally {
    stopProbe();
  }
  if (failure) throw failure.error;
  if (!reports?.length) throw new Error('Health context could not be read.');
  return reports;
}
