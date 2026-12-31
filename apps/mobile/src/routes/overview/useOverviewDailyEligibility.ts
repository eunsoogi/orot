import { useEffect, useReducer, useRef, useState } from 'react';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { pendingPresentationRead } from '../../storage/pendingPresentationRead';
import type { OverviewDailyReportState } from './readOverviewDailyReport';
import { useStoredFirstDisplay } from './storedFirstDisplay';
import { subscribeDailyRecordChanges } from './subscribeDailyRecordChanges';
import type { DailyRecordAnswer } from './useDailyAnalysisPress';

type Check = AiFeatureServices['overviewDailyEligibility'];

/** Check only an exact empty saved-head with a live protected owner. Ordinary
 * app/tab activation does not request a check for an already checked day; it
 * only resumes one that leaving the app or a lock interrupted. `ask` answers a
 * press: with the running check when there is one, else with what is shown. A
 * card without a check of its own, such as a failed or saved summary, reads
 * the records once for that press. */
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
  // The records of the first display answer until a write or an own answer.
  const stored = useStoredFirstDisplay();
  const [written, setWritten] = useState(false);
  const asked = useRef<
    (() => DailyRecordAnswer | Promise<DailyRecordAnswer>) | undefined
  >(undefined);
  const pressRead = useRef<AbortController | undefined>(undefined);
  useEffect(() => () => pressRead.current?.abort(), []);
  const owner = read.status === 'empty' ? read.presentationOwner : undefined;
  const day = owner ? todayIdentity()?.key : undefined;
  useEffect(() => {
    const identity = day ? todayIdentity() : null;
    if (!check || !day || !owner?.() || !identity || identity.key !== day)
      return;
    let stop: (() => void) | undefined;
    let running = false;
    let stale: 'added' | 'changed' | undefined;
    let known: DailyRecordPresence | undefined;
    const waiters = new Set<(records: DailyRecordAnswer) => void>();
    const tell = (records: DailyRecordAnswer) => {
      for (const waiter of waiters) waiter(records);
      waiters.clear();
    };
    const look = () => {
      running = true;
      stale = undefined;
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
      if (!owner()) return tell('dropped');
      // Records added during the check cannot undo a day that has some. After
      // any other write it is asked again, and the shown answer stays until then.
      if (stale === 'changed' || (stale && records !== 'today')) return look();
      known = records;
      setResult({ day, owner, records });
      tell(records);
    };
    const recheck = (write: 'added' | 'changed') => {
      setWritten(true);
      // The new day is another card state, which starts its own check.
      if (todayIdentity()?.key !== day) showNewDay();
      else if (running) stale = stale === 'changed' ? stale : write;
      // An import commits many pages; none of them can undo a day with records.
      else if (write === 'changed' || known !== 'today') look();
    };
    const unsubscribe = subscribeDailyRecordChanges(
      () => recheck('added'),
      () => recheck('changed'),
    );
    look();
    const ask = () =>
      running
        ? new Promise<DailyRecordAnswer>(resolve => waiters.add(resolve))
        : known;
    asked.current = ask;
    return () => {
      if (asked.current === ask) asked.current = undefined;
      tell('dropped');
      unsubscribe();
      stop?.();
    };
  }, [day, owner, check]);

  const ask = () => {
    if (asked.current) return asked.current();
    const identity = todayIdentity();
    if (!check || !identity) return undefined;
    pressRead.current?.abort();
    const controller = new AbortController();
    pressRead.current = controller;
    return check(identity, controller.signal);
  };
  const shown = owner?.() && result?.owner === owner && result.day === day;
  const own = shown ? result.records : undefined;
  return {
    records:
      own ??
      (owner?.() && !written && stored?.dailyKey === day
        ? stored?.records
        : undefined),
    ask,
  };
}
