import type { SavedRecordSummarySource } from '../../diseaseHypotheses/savedSummaries';
import type { EvidenceReference } from '@orot/agent-runtime';
import { fingerprintConsentSnapshot } from '../../agent/execution/consentFingerprint';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import type { prepareApprovedOverviewWorkoutHeartRate } from './overviewWorkoutHeartRateRead';

type Proof = NonNullable<
  Awaited<ReturnType<typeof prepareApprovedOverviewWorkoutHeartRate>>
>;

const kind = 'overview_workout_heart_rate';

export function overviewWorkoutHeartRateReceipt(locator: unknown) {
  if (!locator || typeof locator !== 'object' || Array.isArray(locator)) return;
  const value = locator as Record<string, unknown>;
  if (
    Object.keys(value).length !== 3 ||
    value.kind !== kind ||
    value.version !== 1 ||
    typeof value.revision !== 'string' ||
    !/^sha256:[0-9a-f]{64}$/u.test(value.revision)
  )
    return;
  return { kind, version: 1 as const, revision: value.revision };
}

/** The provider gets only the displayed value and its approved period. The
 * opaque receipt binds both the native sample membership and imported workouts. */
export async function prepareWorkoutHeartRateEvidence(proof: Proof) {
  const digest = await fingerprintConsentSnapshot(proof.revisionInput);
  const locator = overviewWorkoutHeartRateReceipt({
    kind,
    version: 1,
    revision: 'sha256:' + digest,
  });
  if (!locator) return;
  const id = 'overview-workout-heart-rate:' + locator.revision;
  const reference: EvidenceReference = {
    sourceKind: 'personal_record',
    sourceId: id,
    evidenceId: id,
    sourceRevision: locator.revision,
    evidenceRevision: locator.revision,
    locator,
    unit: 'count/min',
    effectiveTime: null,
    reviewState: 'unknown',
  };
  return (registry: LocalEvidenceReferenceRegistry) =>
    registry.add({
      reference,
      content: kind + ': ' + JSON.stringify(proof.fact),
      validate: proof.revalidate,
      async readSource(signal) {
        return (await proof.revalidate(signal))
          ? {
              status: 'available',
              document: {
                sourceKind: 'personal_record',
                records: proof.dependencies,
              },
            }
          : { status: 'changed' };
      },
    });
}

/** Local workout dependencies can be retained without granting a native replay. */
export function validOverviewWorkoutHeartRateSource(
  source: SavedRecordSummarySource,
) {
  const { reference, records } = source;
  const receipt = overviewWorkoutHeartRateReceipt(reference.locator);
  if (!receipt) return false;
  const id = 'overview-workout-heart-rate:' + receipt.revision;
  return (
    reference.sourceKind === 'personal_record' &&
    reference.sourceId === id &&
    reference.evidenceId === id &&
    reference.sourceRevision === receipt.revision &&
    reference.evidenceRevision === receipt.revision &&
    reference.unit === 'count/min' &&
    reference.effectiveTime === null &&
    reference.reviewState === 'unknown' &&
    records.length > 0 &&
    records.length <= 512 &&
    records.every(row => row.kind === 'health_observation') &&
    new Set(records.map(row => row.id)).size === records.length
  );
}
