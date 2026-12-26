import { useEffect, useRef, useState } from 'react';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';

/** The records of the day as far as they are known. `dropped` means that the
 * card moved on before the answer, so nobody waits for it any more. */
export type DailyRecordAnswer = DailyRecordPresence | 'dropped' | undefined;

/** Decide a press only after the records of the day are known: an analysis of
 * a day without records never starts. An answer that could not be established
 * holds nothing back. The wait shows nothing, a second press joins it, and a
 * press whose screen was left in the meantime is forgotten. `refused` counts the
 * presses that a day without records refused for the saved summary `saved`; it
 * is zero again once an analysis starts or another summary is shown. */
export function useDailyAnalysisPress(
  ask: () => DailyRecordAnswer | Promise<DailyRecordAnswer>,
  saved: string | undefined,
) {
  const [refusal, setRefusal] = useState({ saved, times: 0 });
  const waiting = useRef<{ readonly alive: () => boolean } | undefined>(
    undefined,
  );
  useEffect(
    () => () => {
      waiting.current = undefined;
    },
    [],
  );
  const press = (
    alive: () => boolean,
    start: () => void,
    withhold?: () => void,
  ) => {
    if (waiting.current?.alive()) return;
    const decide = (records: DailyRecordAnswer) => {
      if (records === 'none' || records === 'other-day') {
        setRefusal(last => ({
          saved,
          times: last.saved === saved ? last.times + 1 : 1,
        }));
        withhold?.();
      } else if (records !== 'dropped') {
        setRefusal({ saved, times: 0 });
        start();
      }
    };
    const answer = ask();
    if (!(answer instanceof Promise)) {
      waiting.current = undefined;
      decide(answer);
      return;
    }
    const pending = { alive };
    waiting.current = pending;
    const settle = (records: DailyRecordAnswer) => {
      if (waiting.current !== pending) return;
      waiting.current = undefined;
      if (alive()) decide(records);
    };
    answer.then(settle, () => settle(undefined));
  };
  return {
    press,
    refused: saved && refusal.saved === saved ? refusal.times : 0,
  };
}
