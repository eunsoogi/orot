import { emptyDailyActivityCoverage } from './dailyReportActivityCoverage';
import { readDailyReportHistory } from './dailyReportHistory';
import { readDailyReportMedicationContext } from './dailyReportMedicationContext';
import { readDailyReportImports } from './dailyReportImports';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  finishDailyReportSnapshot,
  type SnapshotRevisionInput,
} from './finishDailyReportSnapshot';
import type { EvidenceCandidateScope } from '../evidenceCandidateScope';
import {
  validateDailyReportCalendarWindow,
  type DailyReportCalendarWindow,
} from './dailyReportWindow';
import { readHealthContextGeneration } from './generation';
import { dailyReportGenerationPreparation } from './dailyReportGenerationPreparation';
import { readDailyReportPrimarySources } from './dailyReportPrimarySources';

/** Read all source values and generation fences on one SQLite snapshot. */
export async function readDailyReportSnapshot(
  database: SqlDatabase,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
  signal?: AbortSignal,
  withinSave?: SqlExecutor,
) {
  validateDailyReportCalendarWindow(calendar);
  if (scope.timeRange)
    throw new Error('Daily report scope cannot replace its calendar window.');
  // Sorting selected health records must not create plaintext temporary files.
  if (!withinSave) await database.execute('PRAGMA temp_store = MEMORY');
  let output: Parameters<typeof finishDailyReportSnapshot>[0] | undefined;
  const revisions: SnapshotRevisionInput[] = [];
  const preparation = dailyReportGenerationPreparation(database, withinSave);
  await preparation.transaction(
    async tx => {
      if (!withinSave && !(await preparation.reuse(tx)))
        await preparation.prepare(tx);
      const generation = await readHealthContextGeneration(tx);
      const primary = await readDailyReportPrimarySources(
        tx,
        calendar,
        scope,
        signal,
      );
      const { values, coverage } = primary;
      revisions.push(...primary.revisions);
      // Supporting identity records retain their original times and own deletion lineage.
      const medications = await readDailyReportMedicationContext(
        tx,
        values,
        scope,
        calendar.generationCutoff,
      );
      const linkedDoses = new Set<string>();
      for (const item of medications) {
        const recordId = item.value.record.id;
        revisions.push({
          payload: item.payload,
          record: {
            source: item.value.kind,
            recordId,
            occurrence: { startInclusive: item.at },
            ingestedAt: item.value.record.ingestedAt,
            supportingRecordFor: item.doses,
          },
          lineage: {
            source: item.value.kind,
            recordId,
            kind: item.value.kind,
            localId: recordId,
          },
        });
        values.push(item.value);
        item.doses.forEach(id => linkedDoses.add(id));
      }
      const imports = await readDailyReportImports(tx, calendar, scope);
      revisions.push(...imports.revisions);
      values.push(...imports.values);
      coverage.push(...imports.coverage);
      const unresolved = values.some(
        item => item.kind === 'dose_event' && !linkedDoses.has(item.record.id),
      );
      if (!unresolved) {
        const doseCoverage = coverage.find(
          item => item.source === 'dose_event',
        );
        if (doseCoverage)
          doseCoverage.limitationCodes = doseCoverage.limitationCodes.filter(
            code => code !== 'medication_names_not_resolved',
          );
      }
      const observationCoverage = coverage.find(
        item => item.source === 'health_observation',
      );
      // This is a result of the same protected query, never a second sync probe.
      if (
        calendar.dataWindow &&
        !scope.sourceIds &&
        observationCoverage?.status === 'unknown' &&
        observationCoverage.limitationCodes.every(
          code => code === 'source_sync_unknown',
        )
      ) {
        coverage.push(
          ...emptyDailyActivityCoverage(values, calendar.generationCutoff),
        );
      }
      const history = await readDailyReportHistory(
        tx,
        calendar,
        scope,
        values,
        null,
        signal,
      );
      coverage.push(...history.coverage);
      output = {
        baselineValues: history.baselineValues,
        behaviorValues: history.behaviorValues,
        values,
        lineage: history.lineage,
        sourceSnapshot: {
          ...generation,
          records: history.records,
          coverage,
        },
      };
    },
    () => !signal?.aborted,
  );
  if (!output || signal?.aborted)
    throw new Error('Daily report snapshot cancelled.');
  return finishDailyReportSnapshot(output, revisions, signal);
}
