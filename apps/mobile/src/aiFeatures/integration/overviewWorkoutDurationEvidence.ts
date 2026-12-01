import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint, stableJson } from './evidenceUtils';
import {
  decodeOverviewWorkoutDurationReceipt,
  type prepareOverviewWorkoutDurationFact,
} from './overviewWorkoutDurationFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewWorkoutDurationFact>>
>;
type Receipt = NonNullable<
  ReturnType<typeof decodeOverviewWorkoutDurationReceipt>
>;
export type RestoreOverviewWorkoutDurationSource = (
  receipt: Receipt,
  signal: AbortSignal,
) => Promise<Prepared | undefined>;

export function overviewWorkoutDurationLocator(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'overview_workout_duration',
  );
}

export function validOverviewWorkoutDurationSource(
  source: SavedRecordSummarySource,
) {
  const { reference, records } = source;
  const receipt = decodeOverviewWorkoutDurationReceipt(reference.locator);
  const id = receipt && 'overview-workout-duration:' + receipt.revision;
  return Boolean(
    receipt &&
    reference.sourceKind === 'personal_record' &&
    reference.sourceId === id &&
    reference.evidenceId === id &&
    reference.sourceRevision === receipt.revision &&
    reference.evidenceRevision === receipt.revision &&
    reference.reviewState === 'unknown' &&
    reference.effectiveTime === null &&
    reference.unit === 'min' &&
    records.length >= 1 &&
    records.length <= 128 &&
    records.every(record => record.kind === 'health_observation') &&
    new Set(records.map(record => record.id)).size === records.length,
  );
}

export function overviewWorkoutDurationContent(prepared: Prepared) {
  return 'overview_workout_duration: ' + JSON.stringify(prepared.fact);
}

/** Save exact selected day record dependencies with the narrow result. */
export function registerOverviewWorkoutDurationEvidence(
  registry: LocalEvidenceReferenceRegistry,
  prepared: Prepared,
  original?: EvidenceReference,
) {
  const { retained } = prepared;
  const id = 'overview-workout-duration:' + retained.revision;
  return registry.add({
    reference: original ?? {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: retained.revision,
      evidenceId: id,
      evidenceRevision: retained.revision,
      locator: retained,
      unit: 'min',
      effectiveTime: null,
      reviewState: 'unknown',
    },
    content: overviewWorkoutDurationContent(prepared),
    validate: prepared.revalidate,
    async readSource(signal) {
      return (await prepared.revalidate(signal))
        ? {
            status: 'available',
            document: {
              sourceKind: 'personal_record',
              records: prepared.observations,
            },
          }
        : { status: 'changed' };
    },
  });
}

export async function restoreOverviewWorkoutDurationEvidence(
  source: SavedRecordSummarySource,
  registry: LocalEvidenceReferenceRegistry,
  read: RestoreOverviewWorkoutDurationSource | undefined,
  signal: AbortSignal,
) {
  if (!read || signal.aborted || !validOverviewWorkoutDurationSource(source))
    return;
  const receipt = decodeOverviewWorkoutDurationReceipt(
    source.reference.locator,
  )!;
  try {
    const prepared = await read(receipt, signal);
    if (
      !prepared ||
      signal.aborted ||
      stableJson(prepared.retained) !== stableJson(receipt)
    )
      return;
    const dependencies = prepared.observations.map(row => ({
      kind: row.kind,
      id: row.record.id,
      revision: fingerprint(row.record),
    }));
    // Captured dependencies use stock stable identity ordering.
    const ordered = (rows: SavedRecordSummarySource['records']) =>
      [...rows].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    if (
      stableJson(ordered(dependencies)) !== stableJson(ordered(source.records))
    )
      return;
    return registerOverviewWorkoutDurationEvidence(
      registry,
      prepared,
      source.reference,
    );
  } catch {
    // A restored source is unavailable when exact current membership fails.
  }
}
