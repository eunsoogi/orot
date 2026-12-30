import type { DailySnapshotMembership } from './dailyReportSourceMembership';
import { emptyDailyActivityCoverage } from './dailyReportActivityCoverage';
import { readDailyReportHistory } from './dailyReportHistory';
import { readDailyReportMedicationContext } from './dailyReportMedicationContext';
import { readDailyReportImports } from './dailyReportImports';
import {
  recordDailyDocumentOmission,
  type OmittedDailyDocumentRead,
} from './dailyReportDocumentInventory';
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
import { classifyDailyParentSources } from './dailyReportParentSources';
import { ownedTransactionReadEpoch } from '../../storage/guardedRecordTransaction';
import { independentReadMutation } from '../../storage/protectedReadEpoch';
import {
  hasMemoryOnlyTempStore,
  mayHaveMemoryOnlyTempStore,
} from '../../storage/memoryOnlyTempStore';

/** Read all source values and generation fences on one SQLite snapshot. */
export async function readDailyReportSnapshot(
  database: SqlDatabase,
  calendar: DailyReportCalendarWindow,
  scope: EvidenceCandidateScope,
  signal?: AbortSignal,
  withinSave?: SqlExecutor,
  reproveOmission?: OmittedDailyDocumentRead,
  membership?: DailySnapshotMembership,
) {
  validateDailyReportCalendarWindow(calendar);
  if (scope.timeRange)
    throw new Error('Daily report scope cannot replace its calendar window.');
  let output: Parameters<typeof finishDailyReportSnapshot>[0] | undefined;
  const revisions: SnapshotRevisionInput[] = [];
  const preparation = dailyReportGenerationPreparation(database, withinSave);
  const read = async (tx: SqlExecutor) => {
    if (!withinSave && !(await preparation.reuse(tx)))
      await preparation.prepare(tx);
    const generation = await readHealthContextGeneration(tx);
    const primary = await readDailyReportPrimarySources(
      tx,
      calendar,
      scope,
      signal,
      'report',
      membership,
    );
    const { values, coverage } = primary;
    const independentEvidence = values.some(
      ({ record }) => record.provenance.sourceRecordIds.length === 0,
    );
    revisions.push(...primary.revisions);
    // Supporting identity records retain their original times and own deletion lineage.
    const medications = await readDailyReportMedicationContext(
      tx,
      values,
      scope,
      calendar.generationCutoff,
      membership,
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
    const imports = await readDailyReportImports(tx, calendar, scope, {
      independentEvidence,
      signal,
      reproveOmission,
      membership,
    });
    revisions.push(...imports.revisions);
    values.push(...imports.values);
    coverage.push(...imports.coverage);
    const unresolved = values.some(
      item => item.kind === 'dose_event' && !linkedDoses.has(item.record.id),
    );
    if (!unresolved) {
      const doseCoverage = coverage.find(item => item.source === 'dose_event');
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
      membership,
    );
    coverage.push(...history.coverage);
    // Resolve only identities already present in the admitted evidence. No
    // document payload is fetched to attribute an out-of-window parent.
    const rows = [
      ...values,
      ...history.baselineValues,
      ...history.behaviorValues,
    ];
    membership?.retainedRows(
      rows.map(row => ({ kind: row.kind, id: row.record.id })),
    );
    const present = new Set(rows.map(row => row.record.id));
    const missingParents = rows.flatMap(row => [
      ...row.record.provenance.sourceRecordIds.filter(id => !present.has(id)),
      ...(row.kind === 'transcript_segment'
        ? [row.record.recordingSourceId]
        : []),
    ]);
    membership?.parentIds(missingParents);
    const parents = await classifyDailyParentSources(
      tx,
      missingParents,
      signal,
    ).catch(error => {
      if (signal?.aborted) throw error;
      // Unknown parents are not eligible for external use. Local evidence
      // and independently rooted rows do not require this optional proof.
      return [];
    });
    output = {
      baselineValues: history.baselineValues,
      behaviorValues: history.behaviorValues,
      ...(parents.length
        ? {
            recipientProvenance: {
              opaqueParentIds: parents.flatMap(([id, kind]) =>
                kind === 'opaque' ? [id] : [],
              ),
              audioParentIds: parents.flatMap(([id, kind]) =>
                kind === 'audio' ? [id] : [],
              ),
            },
          }
        : {}),
      values,
      lineage: history.lineage,
      sourceSnapshot: {
        ...generation,
        records: history.records,
        coverage,
      },
    };
  };
  const current = () => !signal?.aborted;
  if (withinSave) {
    await preparation.transaction(read, current);
  } else {
    if (
      mayHaveMemoryOnlyTempStore(database) &&
      independentReadMutation(database) !== undefined
    ) {
      const decline = new Error('Prepared Daily TEMP proof unavailable.');
      let entryEpoch: number | undefined;
      try {
        await preparation.transaction(async tx => {
          const epoch = ownedTransactionReadEpoch(tx);
          entryEpoch = independentReadMutation(database);
          const sameOwner = () =>
            current() &&
            epoch !== undefined &&
            entryEpoch === epoch &&
            ownedTransactionReadEpoch(tx) === epoch &&
            independentReadMutation(database) === epoch;
          if (!sameOwner()) throw decline;
          const memoryOnly = await hasMemoryOnlyTempStore(tx);
          if (!memoryOnly || !sameOwner()) throw decline;
          await read(tx);
        }, current);
      } catch (error) {
        // A no-op COMMIT would incorrectly clear an unrelated unresolved
        // transaction failure. The native adapter can rethrow the same callback
        // error even if rollback is unconfirmed, so also require a live settled
        // epoch after the negative check before touching legacy setup.
        if (
          error !== decline ||
          entryEpoch === undefined ||
          independentReadMutation(database) !== entryEpoch
        )
          throw error;
      }
    }
    if (!output && current()) {
      // Legacy or unproven connections still establish memory-only sorting before reading.
      await database.execute('PRAGMA temp_store = MEMORY');
      if (current()) await preparation.transaction(read, current);
    }
  }
  if (!output || signal?.aborted)
    throw new Error('Daily report snapshot cancelled.');
  return recordDailyDocumentOmission(
    await finishDailyReportSnapshot(output, revisions, signal),
  );
}
