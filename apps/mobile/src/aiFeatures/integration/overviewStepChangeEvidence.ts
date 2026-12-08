import type { createProtectedOverviewStepSource } from './protectedOverviewStepSource';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint, stableJson } from './evidenceUtils';
import {
  decodeOverviewStepChangeReceipt,
  isOverviewComparisonKind,
  type prepareOverviewStepChangeFact,
} from './overviewStepChangeFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewStepChangeFact>>
>;
type Receipt = NonNullable<ReturnType<typeof decodeOverviewStepChangeReceipt>>;
export type RestoreOverviewStepChangeSource = (
  receipt: Receipt,
  signal: AbortSignal,
) => Promise<Prepared | undefined>;

export interface OverviewMetricLocalData {
  readonly readOverviewWorkoutHeartRateSource?: ReturnType<
    typeof import('./protectedOverviewWorkoutHeartRateSource').createProtectedOverviewWorkoutHeartRateSource
  >;
  readonly readOverviewHeartRateSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewHeartRateSource'];
  readonly restoreOverviewHeartRateSource?: import('./overviewHeartRateEvidence').RestoreOverviewHeartRateSource;
  readonly readOverviewWorkoutDurationSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewWorkoutDurationSource'];
  readonly restoreOverviewWorkoutDurationSource?: import('./overviewWorkoutDurationEvidence').RestoreOverviewWorkoutDurationSource;
  readonly readOverviewSleepEpisodeSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewSleepEpisodeSource'];
  readonly restoreOverviewSleepEpisodeSource?: import('./overviewSleepEpisodeEvidence').RestoreOverviewSleepEpisodeSource;
  readonly readOverviewBodyMassSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewBodyMassSource'];
  readonly restoreOverviewBodyMassSource?: import('./overviewBodyMassEvidence').RestoreOverviewBodyMassSource;
  readonly readOverviewStepChangeSource?: ReturnType<
    typeof createProtectedOverviewStepSource
  >['readOverviewStepChangeSource'];
  readonly restoreOverviewStepChangeSource?: RestoreOverviewStepChangeSource;
}

export function overviewStepChangeLocator(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    isOverviewComparisonKind(value.kind),
  );
}

export function validOverviewStepChangeSource(
  source: SavedRecordSummarySource,
) {
  const { reference, records } = source;
  return (
    validOverviewComparisonReference(reference) &&
    records.length >=
      (overviewSleepComparison(source.reference.locator) ? 1 : 2) &&
    records.length <= 4096 &&
    records.every(record => record.kind === 'health_observation') &&
    new Set(records.map(record => record.id)).size === records.length
  );
}

function overviewSleepComparison(locator: unknown) {
  return (
    decodeOverviewStepChangeReceipt(locator)?.kind ===
    'overview_sleep_comparison'
  );
}

/** Verify the exact aggregate identity before dispatch bypasses single-row lookup. */
export function validOverviewComparisonReference(reference: EvidenceReference) {
  const receipt = decodeOverviewStepChangeReceipt(reference.locator);
  const id = receipt && comparisonPrefix(receipt) + receipt.revision;
  return Boolean(
    receipt &&
    reference.sourceKind === 'personal_record' &&
    reference.sourceId === id &&
    reference.evidenceId === id &&
    reference.sourceRevision === receipt.revision &&
    reference.evidenceRevision === receipt.revision &&
    reference.reviewState === 'unknown' &&
    reference.effectiveTime === null &&
    reference.unit === comparisonUnit(receipt),
  );
}

export function overviewStepChangeContent(prepared: Prepared) {
  const label =
    prepared.retained.kind === 'overview_steps_comparison'
      ? 'overview_step_change'
      : prepared.retained.kind;
  return label + ': ' + JSON.stringify(prepared.fact);
}

function comparisonPrefix(receipt: Receipt) {
  return receipt.kind.replaceAll('_', '-') + ':';
}

function comparisonUnit(receipt: Receipt) {
  return {
    overview_steps_comparison: 'count',
    overview_body_mass_comparison: 'kg',
    overview_workout_duration_comparison: 'min',
    overview_sleep_comparison: 'min',
    overview_heart_rate_comparison: 'count/min',
    overview_blood_pressure_comparison: 'mmHg',
  }[receipt.kind];
}

/** Save original, complete-window record dependencies with the narrow result. */
export function registerOverviewStepChangeEvidence(
  registry: LocalEvidenceReferenceRegistry,
  prepared: Prepared,
  original?: EvidenceReference,
) {
  const { retained } = prepared;
  const id = comparisonPrefix(retained) + retained.revision;
  return registry.add({
    reference: original ?? {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: retained.revision,
      evidenceId: id,
      evidenceRevision: retained.revision,
      locator: retained,
      unit: comparisonUnit(retained),
      effectiveTime: null,
      reviewState: 'unknown',
    },
    content: overviewStepChangeContent(prepared),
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

export async function restoreOverviewStepChangeEvidence(
  source: SavedRecordSummarySource,
  registry: LocalEvidenceReferenceRegistry,
  read: RestoreOverviewStepChangeSource | undefined,
  signal: AbortSignal,
) {
  if (!read || signal.aborted || !validOverviewStepChangeSource(source)) return;
  const receipt = decodeOverviewStepChangeReceipt(source.reference.locator)!;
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
    return registerOverviewStepChangeEvidence(
      registry,
      prepared,
      source.reference,
    );
  } catch {
    // A restored source is unavailable when exact current membership fails.
  }
}
