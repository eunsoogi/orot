import type {
  OverviewHeartRateCategory,
  readSelectedOverviewHeartRate,
} from '../../routes/overview/selectedOverviewHeartRate';
import {
  decodeOverviewRevisionFields,
  overviewDependency,
  prepareOverviewMetricFact,
  restoreOverviewMetricFact,
  type OverviewFactInput,
} from './overviewMetricFactBuilder';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewHeartRate>>
>;
type Input = OverviewFactInput<Source>;

type HeartRateReceipt = Readonly<{
  kind: 'overview_heart_rate';
  version: 1;
  asOf: string;
  revision: string;
  category?: 'resting_heart_rate' | 'walking_heart_rate_average';
}>;

/** Heart rate receipts cannot alias another selected metric or a broad period. */
export function decodeOverviewHeartRateReceipt(
  value: unknown,
): HeartRateReceipt | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return;
  const v = value as Record<string, unknown>;
  if (
    v.kind !== 'overview_heart_rate' ||
    v.version !== 1 ||
    Object.keys(v).length !== (v.category === undefined ? 4 : 5) ||
    (v.category !== undefined &&
      v.category !== 'resting_heart_rate' &&
      v.category !== 'walking_heart_rate_average')
  )
    return;
  const fields = decodeOverviewRevisionFields(v);
  if (!fields) return;
  return Object.freeze({
    kind: 'overview_heart_rate',
    version: 1,
    asOf: fields.asOf,
    ...(v.category ? { category: v.category } : {}),
    revision: fields.revision,
  });
}

export function prepareOverviewHeartRateFact(input: Input & { asOf: Date }) {
  return prepareOverviewMetricFact(input, {
    project({ selectionWitness, observations, fact, interval }, asOf) {
      return {
        digestInput: {
          asOf,
          selectionWitness,
          dependencies: observations.map(row => overviewDependency(row.record)),
          fact,
          interval,
        },
        finish(revision) {
          const retained = decodeOverviewHeartRateReceipt({
            kind: 'overview_heart_rate',
            version: 1,
            asOf,
            revision,
            ...(fact.metric !== 'heart_rate' ? { category: fact.metric } : {}),
          });
          return retained && { retained, fact, interval, observations };
        },
      };
    },
  });
}

export function restoreOverviewHeartRateFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  return restoreOverviewMetricFact(
    value,
    input,
    decodeOverviewHeartRateReceipt,
    prepareOverviewHeartRateFact,
  );
}

/** Bind the original category to the same protected owner on live and restored reads. */
export function overviewHeartRateSources(
  owner: (
    signal: AbortSignal,
    active: () => boolean,
    category?: OverviewHeartRateCategory,
  ) => Input | undefined,
) {
  return {
    async readOverviewHeartRateSource(
      signal: AbortSignal,
      active: () => boolean,
      category?: OverviewHeartRateCategory,
    ) {
      const admitted = owner(signal, active, category);
      return (
        admitted &&
        prepareOverviewHeartRateFact({ ...admitted, asOf: new Date() })
      );
    },
    async restoreOverviewHeartRateSource(
      receipt: unknown,
      signal: AbortSignal,
    ) {
      const decoded = decodeOverviewHeartRateReceipt(receipt);
      const admitted = decoded && owner(signal, () => true, decoded.category);
      return admitted && restoreOverviewHeartRateFact(receipt, admitted);
    },
  };
}
