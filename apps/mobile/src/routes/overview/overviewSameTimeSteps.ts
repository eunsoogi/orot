import {
  combineObservationMembers,
  setObservationMembers,
} from '../../healthEvidence/overviewObservationMembers';
import { localQueryTimestampKey } from '@orot/storage';
import type { OverviewMetricProjection } from './metricProjection';
import type { OverviewStepReadPlan } from './overviewStepReadPlan';
import {
  selectDisplayStepPackets,
  type DisplayStepPacket,
} from './overviewStepPackets';

type Day = {
  readonly packets: readonly DisplayStepPacket[];
  readonly uncertain: boolean;
};

import {
  sameTimeStepClockMatches,
  stepCivilDayMs as DAY_MS,
} from './overviewStepCivilClock';

/** Compare identical local clock intervals from the already-read packets.
 * A DST transition, crossing packet, uncertain group or changed source set
 * leaves the ordinary recorded-day comparison in charge. */
export function overviewSameTimeSteps(
  report: Pick<OverviewStepReadPlan, 'days'> & {
    readonly window: { readonly timeZone: string };
  },
  byDate: ReadonlyMap<string, Day>,
  preferred: readonly string[],
): OverviewMetricProjection['sameTimeSteps'] {
  const today = report.days.at(-1);
  const yesterday = report.days.at(-2);
  if (!today?.partial || !yesterday || yesterday.partial) return undefined;

  const start = Date.parse(today.fromInclusive);
  const yesterdayStart = Date.parse(yesterday.fromInclusive);
  const end = Date.parse(today.toExclusive);
  const elapsed = end - start;
  if (
    start - yesterdayStart !== DAY_MS ||
    Date.parse(yesterday.toExclusive) !== start ||
    !(elapsed > 0 && elapsed < DAY_MS)
  )
    return undefined;

  const yesterdayEnd = end - DAY_MS;
  if (!sameTimeStepClockMatches(report.window.timeZone, end, yesterdayEnd))
    return undefined;

  const totals = (day: Day | undefined, cutoff: string) => {
    if (!day || day.uncertain) return undefined;
    const observed = day.packets.filter(packet => packet.from < cutoff);
    if (observed.some(packet => packet.to > cutoff || !packet.source))
      return undefined;
    const { packets } = selectDisplayStepPackets(observed, preferred);
    if (!packets.length) return undefined;
    const count = packets.reduce((sum, packet) => sum + packet.count, 0);
    if (!Number.isSafeInteger(count)) return undefined;
    return {
      count,
      sources: new Set(packets.map(packet => packet.source)),
      packets,
    };
  };

  const previous = totals(
    byDate.get(yesterday.date),
    localQueryTimestampKey(new Date(yesterdayEnd).toISOString()),
  );
  const recent = totals(
    byDate.get(today.date),
    localQueryTimestampKey(today.toExclusive),
  );
  if (
    !previous ||
    !recent ||
    previous.sources.size !== recent.sources.size ||
    [...recent.sources].some(source => !previous.sources.has(source))
  )
    return undefined;

  return setObservationMembers(
    {
      previous: previous.count,
      recent: recent.count,
      previousDate: yesterday.date,
      recentDate: today.date,
    },
    combineObservationMembers([...previous.packets, ...recent.packets]),
  );
}
