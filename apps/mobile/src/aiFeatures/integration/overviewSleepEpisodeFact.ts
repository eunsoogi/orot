import type { readSelectedOverviewSleepEpisode } from '../../routes/overview/selectedOverviewSleepEpisode';
import {
  decodeExactOverviewMetricReceipt,
  prepareOverviewObservationGroup,
  restoreOverviewMetricFact,
  type OverviewFactInput,
} from './overviewMetricFactBuilder';

type Source = NonNullable<
  Awaited<ReturnType<typeof readSelectedOverviewSleepEpisode>>
>;
type Input = OverviewFactInput<Source>;
const kind = 'overview_sleep_episode';

export function decodeOverviewSleepEpisodeReceipt(value: unknown) {
  return decodeExactOverviewMetricReceipt(value, kind);
}

export function prepareOverviewSleepEpisodeFact(input: Input & { asOf: Date }) {
  return prepareOverviewObservationGroup(input, kind);
}

export function restoreOverviewSleepEpisodeFact(
  value: unknown,
  input: Input & { now?: () => number },
) {
  return restoreOverviewMetricFact(
    value,
    input,
    decodeOverviewSleepEpisodeReceipt,
    prepareOverviewSleepEpisodeFact,
  );
}
