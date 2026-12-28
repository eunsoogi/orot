import { fingerprint } from './evidenceUtils';
import {
  createOverviewMetricEvidence,
  type RestoreOverviewMetricSource,
} from './overviewMetricEvidenceBuilder';
import {
  decodeOverviewBodyMassReceipt,
  type prepareOverviewBodyMassFact,
} from './overviewBodyMassFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewBodyMassFact>>
>;
type Receipt = NonNullable<ReturnType<typeof decodeOverviewBodyMassReceipt>>;
export type RestoreOverviewBodyMassSource = RestoreOverviewMetricSource<
  Receipt,
  Prepared
>;

const evidence = createOverviewMetricEvidence<Receipt, Prepared>({
  decode: decodeOverviewBodyMassReceipt,
  isKind: value => value === 'overview_body_mass',
  prefix: () => 'overview-body-mass:',
  unit: () => 'kg',
  label: () => 'overview_body_mass',
  validRecords: ({ records }) =>
    records.length === 1 && records[0]?.kind === 'health_observation',
  matches(observations, records) {
    const observation = observations[0];
    const dependency = records[0];
    return Boolean(
      observation &&
      observation.kind === dependency?.kind &&
      observation.record.id === dependency.id &&
      fingerprint(observation.record) === dependency.revision,
    );
  },
});

export const overviewBodyMassLocator = evidence.locator;
export const validOverviewBodyMassSource = evidence.validSource;
export const validOverviewBodyMassReference = evidence.validReference;
export const overviewBodyMassContent = evidence.content;
export const registerOverviewBodyMassEvidence = evidence.register;
export const restoreOverviewBodyMassEvidence = evidence.restore;
