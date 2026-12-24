import { useEffect, useRef } from 'react';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';

/** The records of the day as far as they are known. `dropped` means that the
 * card moved on before the answer, so nobody waits for it any more. */
export type DailyRecordAnswer = DailyRecordPresence | 'dropped' | undefined;

/** Decide a press only after the records of the day are known: an analysis of
 * a day without records never starts. An answer that could not be established
 * holds nothing back. The wait shows nothing, a second press joins it, and a
 * press whose screen was left in the meantime is forgotten. */
export function useDailyAnalysisPress(
  ask: () => DailyRecordAnswer | Promise<DailyRecordAnswer>,
) {
  const waiting = useRef<{ readonly alive: () => boolean } | undefined>(
    undefined,
  );
  useEffect(
    () => () => {
      waiting.current = undefined;
    },
    [],
  );
  return (alive: () => boolean, start: () => void, withhold?: () => void) => {
    if (waiting.current?.alive()) return;
    const decide = (records: DailyRecordAnswer) => {
      if (records === 'none' || records === 'other-day') withhold?.();
      else if (records !== 'dropped') start();
    };
    const answer = ask();
    if (!(answer instanceof Promise)) {
      waiting.current = undefined;
      decide(answer);
      return;
    }
    const press = { alive };
    waiting.current = press;
    const settle = (records: DailyRecordAnswer) => {
      if (waiting.current !== press) return;
      waiting.current = undefined;
      if (alive()) decide(records);
    };
    answer.then(settle, () => settle(undefined));
  };
}
