import { useEffect, useReducer, useState } from 'react';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import { subscribeDailyRecordChanges } from './subscribeDailyRecordChanges';

type Check = AiFeatureServices['overviewDailyEligibility'];

/** Check only an exact empty saved-head with a live protected owner. Ordinary
 * app/tab activation does not request a check for an already checked day; it
 * only resumes one that leaving the app or a lock interrupted. */
export function useOverviewDailyEligibility(
  read: OverviewDailyReportState,
  check?: Check,
) {
  const [, showNewDay] = useReducer((value: number) => value + 1, 0);
  const [result, setResult] = useState<{
    day: string;
    owner: () => boolean;
    records: DailyRecordPresence | undefined;
  }>();
  const owner = read.status === 'empty' ? read.presentationOwner : undefined;
  const day = owner ? todayIdentity()?.key : undefined;
  useEffect(() => {
    const identity = day ? todayIdentity() : null;
    if (!check || !day || !owner?.() || !identity || identity.key !== day)
      return;
    let stop: (() => void) | undefined;
    let running = false;
    let stale = false;
    let known: DailyRecordPresence | undefined;
    const look = () => {
      running = true;
      stale = false;
      stop = pendingPresentationRead(
        async signal => {
          const records = await check(identity, signal);
          if (!signal.aborted) settle(records);
        },
        () => settle(undefined),
      );
    };
    const settle = (records: DailyRecordPresence | undefined) => {
      running = false;
      if (!owner()) return;
      // A write during the check can only have added to a day with records.
      // Any other answer is asked again, and the shown one stays until then.
      if (stale && records !== 'today') return look();
      known = records;
      setResult({ day, owner, records });
    };
    const changed = () => {
      // The new day is another card state, which starts its own check.
      if (todayIdentity()?.key !== day) showNewDay();
      else if (running) stale = true;
      else look();
    };
    const added = () => {
      // An import commits many pages; none of them can undo a day with records.
      if (known !== 'today' || todayIdentity()?.key !== day) changed();
    };
    const unsubscribe = subscribeDailyRecordChanges(added, changed);
    look();
    return () => {
      unsubscribe();
      stop?.();
    };
  }, [day, owner, check]);

  return owner?.() && result?.owner === owner && result.day === day
    ? result.records
    : undefined;
}
