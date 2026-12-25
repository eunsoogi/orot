import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint, stableJson } from './evidenceUtils';
import type { prepareOverviewStepFact } from './overviewStepFact';
import {
  decodeRetainedOverviewStepFact,
  type RetainedOverviewStepFact,
} from './retainedOverviewStepFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewStepFact>>
>;
export type RestoreOverviewStepSource = (
  receipt: RetainedOverviewStepFact,
  signal: AbortSignal,
) => Promise<Prepared | undefined>;

export function overviewStepLocator(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'overview_steps',
  );
}

export function overviewStepDependencies(prepared: Prepared) {
  return prepared.observations.map(row => ({
    kind: row.kind,
    id: row.record.id,
    revision: fingerprint(row.record),
  }));
}

/** The receipt and every field of the reference that carries it agree. Whether
 * its records are still current is decided by the registry's own check. */
export function validOverviewStepReference(reference: EvidenceReference) {
  const receipt = decodeRetainedOverviewStepFact(reference.locator);
  const id = receipt && 'overview-steps:' + receipt.revision;
  return Boolean(
    receipt &&
    reference.sourceKind === 'personal_record' &&
    reference.sourceId === id &&
    reference.evidenceId === id &&
    reference.sourceRevision === receipt.revision &&
    reference.evidenceRevision === receipt.revision &&
    reference.reviewState === 'unknown' &&
    reference.effectiveTime === null &&
    reference.unit === 'count',
  );
}

export function validOverviewStepSource(source: SavedRecordSummarySource) {
  const { reference, records } = source;
  return (
    validOverviewStepReference(reference) &&
    records.length > 0 &&
    records.length <= 4096 &&
    records.every(record => record.kind === 'health_observation') &&
    new Set(records.map(record => record.id)).size === records.length
  );
}

/** Uses the stock original-record dependency rows. Only the explicitly
 * bound Steps content, not the original records, is returned to the model. */
export function registerOverviewStepEvidence(
  registry: LocalEvidenceReferenceRegistry,
  prepared: Prepared,
  original?: EvidenceReference,
) {
  const { retained } = prepared;
  const id = 'overview-steps:' + retained.revision;
  return registry.add({
    reference: original ?? {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: retained.revision,
      evidenceId: id,
      evidenceRevision: retained.revision,
      locator: retained,
      unit: 'count',
      effectiveTime: null,
      reviewState: 'unknown',
    },
    content: prepared.content,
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

export async function restoreOverviewStepEvidence(
  source: SavedRecordSummarySource,
  registry: LocalEvidenceReferenceRegistry,
  read: RestoreOverviewStepSource | undefined,
  signal: AbortSignal,
) {
  if (!read || signal.aborted || !validOverviewStepSource(source)) return;
  const receipt = decodeRetainedOverviewStepFact(source.reference.locator)!;
  try {
    const prepared = await read(receipt, signal);
    if (
      !prepared ||
      signal.aborted ||
      stableJson(prepared.retained) !== stableJson(receipt) ||
      stableJson(overviewStepDependencies(prepared)) !==
        stableJson(source.records)
    )
      return;
    return registerOverviewStepEvidence(registry, prepared, source.reference);
  } catch {
    // Missing owner or stale source stays unavailable.
  }
}
