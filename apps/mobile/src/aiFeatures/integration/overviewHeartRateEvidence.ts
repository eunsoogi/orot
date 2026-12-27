import { localQueryTimestampKey } from '@orot/storage';
import type { AiFeatureLocalData } from './localData';
import { openAnswerRecords } from './openAnswerSource';
import type { HealthContextHeartRatePeriod } from '../../conversationTools/healthContextHeartRate';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  boundedOverviewObservations,
  createOverviewMetricEvidence,
  type RestoreOverviewMetricSource,
} from './overviewMetricEvidenceBuilder';
import {
  decodeOverviewHeartRateReceipt,
  type prepareOverviewHeartRateFact,
} from './overviewHeartRateFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewHeartRateFact>>
>;
type Receipt = NonNullable<ReturnType<typeof decodeOverviewHeartRateReceipt>>;
export type RestoreOverviewHeartRateSource = RestoreOverviewMetricSource<
  Receipt,
  Prepared
>;

const evidence = createOverviewMetricEvidence<Receipt, Prepared>({
  decode: decodeOverviewHeartRateReceipt,
  isKind: value => value === 'overview_heart_rate',
  prefix: () => 'overview-heart-rate:',
  unit: () => 'count/min',
  label: () => 'overview_heart_rate',
  validRecords: ({ records }) => boundedOverviewObservations(records, 1, 4096),
});

export const overviewHeartRateLocator = evidence.locator;
export const validOverviewHeartRateSource = evidence.validSource;
export const overviewHeartRateContent = evidence.content;
export const registerOverviewHeartRateEvidence = evidence.register;
export const restoreOverviewHeartRateEvidence = evidence.restore;

/** The requested window must contain the complete displayed civil day. */
export async function prepareOverviewHeartRateRegistration(
  data: AiFeatureLocalData,
  scope: HealthContextHeartRatePeriod,
  signal: AbortSignal,
  current: () => boolean,
) {
  const read = data.readOverviewHeartRateSource;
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
    registerOverviewHeartRateEvidence(
      registry,
      prepared,
      openAnswerRecords(data),
    );
}
