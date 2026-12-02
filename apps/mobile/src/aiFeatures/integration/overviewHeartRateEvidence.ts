import { localQueryTimestampKey } from '@orot/storage';
import type { AiFeatureLocalData } from './localData';
import type { ConversationHeartRateRequest } from './conversationHeartRateRequest';
import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint, stableJson } from './evidenceUtils';
import {
  decodeOverviewHeartRateReceipt,
  type prepareOverviewHeartRateFact,
} from './overviewHeartRateFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewHeartRateFact>>
>;
type Receipt = NonNullable<ReturnType<typeof decodeOverviewHeartRateReceipt>>;
export type RestoreOverviewHeartRateSource = (
  receipt: Receipt,
  signal: AbortSignal,
) => Promise<Prepared | undefined>;

export function overviewHeartRateLocator(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'overview_heart_rate',
  );
}

export function validOverviewHeartRateSource(source: SavedRecordSummarySource) {
  const { reference, records } = source;
  const receipt = decodeOverviewHeartRateReceipt(reference.locator);
  const id = receipt && 'overview-heart-rate:' + receipt.revision;
  return Boolean(
    receipt &&
    reference.sourceKind === 'personal_record' &&
    reference.sourceId === id &&
    reference.evidenceId === id &&
    reference.sourceRevision === receipt.revision &&
    reference.evidenceRevision === receipt.revision &&
    reference.reviewState === 'unknown' &&
    reference.effectiveTime === null &&
    reference.unit === 'count/min' &&
    records.length >= 1 &&
    records.length <= 4096 &&
    records.every(record => record.kind === 'health_observation') &&
    new Set(records.map(record => record.id)).size === records.length,
  );
}

export function overviewHeartRateContent(prepared: Prepared) {
  return 'overview_heart_rate: ' + JSON.stringify(prepared.fact);
}

/** Save exact selected day record dependencies with the narrow result. */
export function registerOverviewHeartRateEvidence(
  registry: LocalEvidenceReferenceRegistry,
  prepared: Prepared,
  original?: EvidenceReference,
) {
  const { retained } = prepared;
  const id = 'overview-heart-rate:' + retained.revision;
  return registry.add({
    reference: original ?? {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: retained.revision,
      evidenceId: id,
      evidenceRevision: retained.revision,
      locator: retained,
      unit: 'count/min',
      effectiveTime: null,
      reviewState: 'unknown',
    },
    content: overviewHeartRateContent(prepared),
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

export async function restoreOverviewHeartRateEvidence(
  source: SavedRecordSummarySource,
  registry: LocalEvidenceReferenceRegistry,
  read: RestoreOverviewHeartRateSource | undefined,
  signal: AbortSignal,
) {
  if (!read || signal.aborted || !validOverviewHeartRateSource(source)) return;
  const receipt = decodeOverviewHeartRateReceipt(source.reference.locator)!;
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
    return registerOverviewHeartRateEvidence(
      registry,
      prepared,
      source.reference,
    );
  } catch {
    // A restored source is unavailable when exact current membership fails.
  }
}

/** The approved interval must contain the complete displayed civil day. */
export async function prepareOverviewHeartRateRegistration(
  read: AiFeatureLocalData['readOverviewHeartRateSource'],
  scope: ConversationHeartRateRequest,
  signal: AbortSignal,
  current: () => boolean,
) {
  if (!read || scope.category === 'workout_heart_rate') return;
  const prepared = await read(signal, current, scope.category);
  if (
    !prepared ||
    localQueryTimestampKey(prepared.interval.fromInclusive) <
      localQueryTimestampKey(scope.fromInclusive) ||
    localQueryTimestampKey(prepared.interval.toExclusive) >
      localQueryTimestampKey(scope.toExclusive)
  )
    return;
  return (registry: LocalEvidenceReferenceRegistry) =>
    registerOverviewHeartRateEvidence(registry, prepared);
}
