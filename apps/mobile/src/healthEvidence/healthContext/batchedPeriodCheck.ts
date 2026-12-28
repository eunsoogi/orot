import type { VisitQuestionHealthContextSource } from '@orot/domain';
import type { SqlExecutor } from '@orot/storage';
import {
  readBatchedQuantityPeriodReports,
  type BatchedQuantityPeriodRequest,
} from './batchedPeriodReports';
import { readHealthContextGeneration } from './generation';
import { readHealthContextReport } from './reader';
import { healthContextRevision } from './scope';

/** Whether a cited period still gives the report that was cited. When
 * `prefetchedSources` is given, all distinct unsettled measurement/activity
 * windows are validated together in a fixed number of SQL statements instead
 * of once per distinct window. */
export function createHealthPeriodCheck(
  tx: SqlExecutor,
  prefetchedSources?: readonly VisitQuestionHealthContextSource[],
) {
  const reports = new Map<string, ReturnType<typeof readHealthContextReport>>();
  let batch:
    | Promise<Awaited<ReturnType<typeof readBatchedQuantityPeriodReports>>>
    | undefined;
  const loadBatch = () =>
    (batch ??= (async () => {
      const generation = await readHealthContextGeneration(tx);
      const seen = new Set<string>();
      const requests: BatchedQuantityPeriodRequest[] = [];
      for (const source of prefetchedSources ?? []) {
        const { topic, window } = source.scope;
        if (
          (topic !== 'measurements' && topic !== 'activity') ||
          window.typedHeartRateCategory !== undefined ||
          source.deletionGeneration !== generation.deletionGeneration
        )
          continue;
        const key = JSON.stringify([topic, window]);
        if (!seen.has(key)) {
          seen.add(key);
          requests.push({ key, topic, window });
        }
      }
      return readBatchedQuantityPeriodReports(tx, requests, generation);
    })());
  return async (source: VisitQuestionHealthContextSource) => {
    const { topic, window } = source.scope;
    if (topic !== 'measurements' && topic !== 'activity') return true;
    const key = JSON.stringify([topic, window]);
    if (prefetchedSources && window.typedHeartRateCategory === undefined) {
      const { generation, reports: batched } = await loadBatch();
      if (generation.deletionGeneration !== source.deletionGeneration)
        return false;
      const report = batched.get(key);
      if (report)
        return healthContextRevision(source.scope, report) === source.revision;
    }
    const reading =
      reports.get(key) ?? readHealthContextReport(tx, window, [topic]);
    reports.set(key, reading);
    const report = await reading;
    return (
      report.deletionGeneration === source.deletionGeneration &&
      healthContextRevision(source.scope, report) === source.revision
    );
  };
}
