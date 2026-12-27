import {
  boundedOverviewObservations,
  createOverviewMetricEvidence,
  type RestoreOverviewMetricSource,
} from './overviewMetricEvidenceBuilder';
import {
  decodeOverviewSleepEpisodeReceipt,
  type prepareOverviewSleepEpisodeFact,
} from './overviewSleepEpisodeFact';

type Prepared = NonNullable<
  Awaited<ReturnType<typeof prepareOverviewSleepEpisodeFact>>
>;
type Receipt = NonNullable<
  ReturnType<typeof decodeOverviewSleepEpisodeReceipt>
>;
export type RestoreOverviewSleepEpisodeSource = RestoreOverviewMetricSource<
  Receipt,
  Prepared
>;

const evidence = createOverviewMetricEvidence<Receipt, Prepared>({
  decode: decodeOverviewSleepEpisodeReceipt,
  isKind: value => value === 'overview_sleep_episode',
  prefix: () => 'overview-sleep-episode:',
  unit: () => 'min',
  label: () => 'overview_sleep_episode',
  validRecords: ({ records }) => boundedOverviewObservations(records, 1, 512),
});

export const overviewSleepEpisodeLocator = evidence.locator;
export const validOverviewSleepEpisodeSource = evidence.validSource;
export const validOverviewSleepEpisodeReference = evidence.validReference;
export const overviewSleepEpisodeContent = evidence.content;
export const registerOverviewSleepEpisodeEvidence = evidence.register;
export const restoreOverviewSleepEpisodeEvidence = evidence.restore;
