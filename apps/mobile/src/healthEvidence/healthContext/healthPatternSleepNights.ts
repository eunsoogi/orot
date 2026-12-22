import type { SqlResult } from '@orot/storage';
import { sleepEpisodeBreakMilliseconds as gap } from '../../routes/overview/overviewSleepEpisode';
import { dateKey, dayFormatter, shiftDate } from './calendarDate';
import {
  earlyMorningEndMinute,
  healthPatternClockFormatter,
  healthPatternClockMinute,
} from './healthPatternClock';
import { sleepStageProjection } from './healthPatternSleepStages';
import type { HealthContextDay, HealthContextWindow } from './types';

export const maximumEpisodeMembers = 512;

/** `overnight` keeps only sleep that began before midnight, as every shared
 * comparison does. `through-early-morning` also gives sleep that began before
 * 05:00 to the evening before it, which only the meal comparison asks for. */
export type SleepNightScope = 'overnight' | 'through-early-morning';

export type PatternSleepEpisode = Readonly<{
  wakeDate: string;
  /** Evening this night belongs to. It is the calendar date sleep began,
   * except for a `through-early-morning` night that began after midnight. */
  bedtimeDate: string;
  /** Local-only exact ordering witness, never offered to an analysis model. */
  onsetKey: string;
  bedtime: number;
  wake: number;
  asleepSeconds: number;
  stageSeconds?: Readonly<{ deepSeconds: number; remSeconds: number }>;
  /** Aggregate membership cardinality, never IDs or provider output. */
  memberCount: number;
}>;

export type SelectedSleepEpisode = PatternSleepEpisode &
  Readonly<{
    lineage?: Readonly<{
      onset: number;
      through: number;
      sourceKey: string;
      ids: readonly string[];
    }>;
  }>;

/** Turn episode envelopes into one unambiguous night per wake date. Two
 * qualifying episodes on one wake date leave that night out. */
export function projectSleepNights(
  rows: SqlResult['rows'],
  days: readonly HealthContextDay[],
  window: HealthContextWindow,
  withMembers: boolean,
  nights: SleepNightScope,
): readonly SelectedSleepEpisode[] {
  const complete = new Set(
    days.filter(day => !day.partial).map(day => day.date),
  );
  const fromMs = Date.parse(window.fromInclusive);
  const throughMs = Date.parse(window.toExclusive);
  const civil = dayFormatter(window.timeZone);
  const clock = healthPatternClockFormatter(window.timeZone);
  const unique = new Map<string, SelectedSleepEpisode | undefined>();
  for (const row of rows) {
    const { onset_ms: onset, wake_ms: wake, asleep_ms: asleep } = row;
    if (
      typeof row.onset_key !== 'string' ||
      typeof onset !== 'number' ||
      typeof wake !== 'number' ||
      typeof asleep !== 'number' ||
      !Number.isSafeInteger(onset) ||
      !Number.isSafeInteger(wake) ||
      !Number.isSafeInteger(asleep) ||
      asleep <= 0 ||
      asleep > wake - onset ||
      onset - gap <= fromMs ||
      wake + gap >= throughMs
    )
      continue;
    const onsetDate = dateKey(civil, onset);
    const wakeDate = dateKey(civil, wake);
    const onsetMinute = healthPatternClockMinute(
      clock,
      new Date(onset).toISOString(),
    );
    const bedtimeDate =
      nights === 'through-early-morning' &&
      onsetDate === wakeDate &&
      onsetMinute < earlyMorningEndMinute
        ? shiftDate(onsetDate, -1)
        : onsetDate;
    if (
      wakeDate !== shiftDate(bedtimeDate, 1) ||
      !complete.has(bedtimeDate) ||
      !complete.has(wakeDate)
    )
      continue;
    if (unique.has(wakeDate)) {
      unique.set(wakeDate, undefined);
      continue;
    }
    unique.set(wakeDate, undefined);
    const memberCount = row.member_count;
    if (
      typeof memberCount !== 'number' ||
      !Number.isSafeInteger(memberCount) ||
      memberCount <= 0 ||
      memberCount > maximumEpisodeMembers
    )
      continue;
    let lineage: SelectedSleepEpisode['lineage'];
    if (withMembers) {
      if (
        typeof row.member_sensor !== 'string' ||
        typeof row.member_ids !== 'string'
      )
        continue;
      const ids: unknown = JSON.parse(row.member_ids);
      if (
        !Array.isArray(ids) ||
        !ids.length ||
        ids.length !== memberCount ||
        !ids.every(id => typeof id === 'string' && id.length > 0) ||
        new Set(ids).size !== ids.length
      )
        continue;
      lineage = {
        onset,
        through: wake,
        sourceKey: row.member_sensor,
        ids: ids.sort(),
      };
    }
    const episode = {
      wakeDate,
      bedtimeDate,
      onsetKey: row.onset_key,
      bedtime: (onsetMinute + 720) % 1440,
      wake: healthPatternClockMinute(clock, new Date(wake).toISOString()),
      asleepSeconds: asleep / 1000,
      ...sleepStageProjection(row),
      memberCount,
      ...(lineage ? { lineage } : {}),
    };
    unique.set(wakeDate, episode);
  }
  return [...unique.values()].flatMap(episode => (episode ? [episode] : []));
}
