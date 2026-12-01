import type { EvidenceReference } from '@orot/agent-runtime';
import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { fingerprint, stableJson } from './evidenceUtils';
import {
  decodeOverviewBodyMassReceipt,
  type prepareOverviewBodyMassFact,
} from './overviewBodyMassFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewBodyMassFact>>
>;
type Receipt = NonNullable<ReturnType<typeof decodeOverviewBodyMassReceipt>>;
export type RestoreOverviewBodyMassSource = (
  receipt: Receipt,
  signal: AbortSignal,
) => Promise<Prepared | undefined>;

export function overviewBodyMassLocator(value: unknown): boolean {
  return Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    'kind' in value &&
    value.kind === 'overview_body_mass',
  );
}

export function validOverviewBodyMassSource(source: SavedRecordSummarySource) {
  const { reference, records } = source;
  const receipt = decodeOverviewBodyMassReceipt(reference.locator);
  const id = receipt && 'overview-body-mass:' + receipt.revision;
  return Boolean(
    receipt &&
    reference.sourceKind === 'personal_record' &&
    reference.sourceId === id &&
    reference.evidenceId === id &&
    reference.sourceRevision === receipt.revision &&
    reference.evidenceRevision === receipt.revision &&
    reference.reviewState === 'unknown' &&
    reference.effectiveTime === null &&
    reference.unit === 'kg' &&
    records.length === 1 &&
    records[0]?.kind === 'health_observation',
  );
}

export function overviewBodyMassContent(prepared: Prepared) {
  return 'overview_body_mass: ' + JSON.stringify(prepared.fact);
}

/** Save the one exact winning observation with the narrow result. */
export function registerOverviewBodyMassEvidence(
  registry: LocalEvidenceReferenceRegistry,
  prepared: Prepared,
  original?: EvidenceReference,
) {
  const { retained } = prepared;
  const id = 'overview-body-mass:' + retained.revision;
  return registry.add({
    reference: original ?? {
      sourceKind: 'personal_record',
      sourceId: id,
      sourceRevision: retained.revision,
      evidenceId: id,
      evidenceRevision: retained.revision,
      locator: retained,
      unit: 'kg',
      effectiveTime: null,
      reviewState: 'unknown',
    },
    content: overviewBodyMassContent(prepared),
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

export async function restoreOverviewBodyMassEvidence(
  source: SavedRecordSummarySource,
  registry: LocalEvidenceReferenceRegistry,
  read: RestoreOverviewBodyMassSource | undefined,
  signal: AbortSignal,
) {
  if (!read || signal.aborted || !validOverviewBodyMassSource(source)) return;
  const receipt = decodeOverviewBodyMassReceipt(source.reference.locator)!;
  try {
    const prepared = await read(receipt, signal);
    if (
      !prepared ||
      signal.aborted ||
      stableJson(prepared.retained) !== stableJson(receipt)
    )
      return;
    const observation = prepared.observations[0];
    const dependency = source.records[0];
    if (
      !observation ||
      observation.kind !== dependency?.kind ||
      observation.record.id !== dependency.id ||
      fingerprint(observation.record) !== dependency.revision
    )
      return;
    return registerOverviewBodyMassEvidence(
      registry,
      prepared,
      source.reference,
    );
  } catch {
    // A restored source is unavailable when exact current membership fails.
  }
}
