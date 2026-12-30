import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { readHealthContextGeneration } from './generation';
import { HealthContextChangedError } from './healthContextChangedError';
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

// One generation-fenced transaction. A rolled-back or changed read throws
// before anything is published.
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
        reports = await calculateGenerationCheckedReports(
          tx,
          calculate,
          signal,
        );
      } catch (error) {
        // These queries are read-only. Report invalidation after commit so a
        // same-connection write interleaved by the native adapter is not undone.
        failure = { error };
      }
    });
  } finally {
    stopProbe();
  }
  if (failure) throw failure.error;
  if (!reports?.length) throw new Error('Health context could not be read.');
  // A rolled-back transaction must never publish a cache entry. The adapter
  // resolves only after commit; recheck outside it before reuse/publication.
  const committed = await readHealthContextGeneration(database);
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  if (reports.some(report => !sameGeneration(report, committed)))
    throw new HealthContextChangedError(
      'Health context changed before publication.',
    );
  return reports;
}

/** Same generation fence for a caller's already-owned native read transaction. */
export async function calculateGenerationCheckedReports(
  tx: SqlExecutor,
  calculate: (tx: SqlExecutor) => Promise<readonly HealthContextReport[]>,
  signal?: AbortSignal,
) {
  const before = await readHealthContextGeneration(tx);
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  const reports = await calculate(tx);
  const after = await readHealthContextGeneration(tx);
  if (signal?.aborted) throw new Error('Health context was cancelled.');
  if (
    reports.some(
      report =>
        !sameGeneration(before, report) || !sameGeneration(after, report),
    )
  )
    throw new HealthContextChangedError(
      'Health context changed during aggregation.',
    );

  return reports;
}
