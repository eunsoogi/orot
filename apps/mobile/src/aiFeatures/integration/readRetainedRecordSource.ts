import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import { importedWorkoutUUID } from '../../healthkit/workoutHeartRate';
import type { EvidenceSourceReadResult } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';
import type { AiFeatureLocalData } from './localData';
import { readSavedManualHistorySource } from './manualHistoryEvidence';

/** A saved workout receipt can only open its exact local workout rows. It
 * cannot reconstruct the linked sample set or authorize a new measurement. */
export async function readRetainedRecordSource(
  source: SavedRecordSummarySource,
  data: AiFeatureLocalData,
  signal: AbortSignal,
  workout: boolean,
): Promise<EvidenceSourceReadResult> {
  if (signal.aborted) return { status: 'unavailable' };
  // A single memory, manual-history or meal item cannot stand in for additional stored dependencies.
  const special = source.records.filter(
    record =>
      record.kind === 'reviewed_memory' ||
      record.kind === 'manual_history' ||
      record.kind === 'meal_record',
  );
  if (
    !source.records.length ||
    (special.length > 0 && source.records.length !== 1) ||
    (source.reference.sourceKind === 'reviewed_memory') !==
      (special[0]?.kind === 'reviewed_memory')
  )
    return { status: 'unavailable' };
  const records = [];
  for (const descriptor of source.records) {
    if (descriptor.kind === 'reviewed_memory') {
      const memory = (await data.loadMemoryRecords()).find(
        item => item.id === descriptor.id,
      );
      if (!memory) return { status: 'missing' };
      if (
        fingerprint({ text: memory.text, meta: memory.meta }) !==
        descriptor.revision
      )
        return { status: 'changed' };
      return {
        status: 'available',
        document: { sourceKind: 'reviewed_memory', record: memory },
      };
    }
    if (descriptor.kind === 'manual_history')
      return readSavedManualHistorySource(descriptor, data.manualHistory);
    if (descriptor.kind === 'meal_record')
      return data.readMealTimeSource
        ? data.readMealTimeSource(descriptor, signal)
        : { status: 'unavailable' };
    const record = await data.repository.readRecord(
      descriptor.kind,
      descriptor.id,
      signal,
    );
    if (!record) return { status: 'missing' };
    if (fingerprint(record) !== descriptor.revision)
      return { status: 'changed' };
    const row = { kind: descriptor.kind, record } as LocalHealthEvidenceRecord;
    if (
      workout &&
      (row.kind !== 'health_observation' || !importedWorkoutUUID(row.record))
    )
      return { status: 'unavailable' };
    records.push(row);
  }
  const stale = await data.loadStaleArtifacts(
    records.map(entry => ({ kind: entry.kind, id: entry.record.id })),
    signal,
  );
  if (stale.length) return { status: 'changed' };
  return signal.aborted
    ? { status: 'unavailable' }
    : {
        status: 'available',
        document: { sourceKind: 'personal_record', records },
      };
}
