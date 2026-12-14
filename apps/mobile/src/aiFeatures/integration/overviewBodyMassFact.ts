import type { readSelectedOverviewBodyMass } from '../../routes/overview/selectedOverviewBodyMass';
import {
  decodeExactOverviewMetricReceipt,
  overviewDependency,
  prepareOverviewMetricFact,
  restoreOverviewMetricFact,
  type OverviewFactInput,
} from './overviewMetricFactBuilder';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewBodyMass>>
>;
type Input = OverviewFactInput<Source>;
const kind = 'overview_body_mass';

export function decodeOverviewBodyMassReceipt(value: unknown) {
  return decodeExactOverviewMetricReceipt(value, kind);
}

export function prepareOverviewBodyMassFact(input: Input & { asOf: Date }) {
  return prepareOverviewMetricFact(input, {
    project({ selectionWitness, sourceObservation, fact }, asOf) {
      return {
        digestInput: {
          asOf,
          selectionWitness,
          dependency: overviewDependency(sourceObservation),
          fact,
        },
        finish(revision) {
          const retained = decodeOverviewBodyMassReceipt({
            kind,
            version: 1,
            asOf,
            revision,
          });
          return (
            retained && {
              retained,
              fact,
              observations: [
                {
                  kind: 'health_observation' as const,
                  record: sourceObservation,
                },
              ],
            }
          );
        },
      };
    },
  });
}

export function restoreOverviewBodyMassFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  return restoreOverviewMetricFact(
    value,
    input,
    decodeOverviewBodyMassReceipt,
    prepareOverviewBodyMassFact,
  );
}
