import { useCallback, useContext, useEffect, useState } from 'react';
import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
import { StartupOverviewContext } from './startupOverviewHandoff';
import type { SelectedOverviewSnapshot } from './selectedOverviewSnapshot';
import type { OverviewHeartWorkoutSnapshot } from './overviewHeartGeneration';
import {
  settleWorkoutAnswer,
  type OverviewWorkoutAnswer,
} from './overviewWorkoutAnswer';
import { overviewWorkoutStorage } from './readOverviewWorkoutChoicePeriod';

/** Keep the stored answer equal to the last one that the read gave, and delete
 * one that no longer answers. The write waits for the first display: a commit
 * during the startup would retire the reads that the splash waits for. */
export function useStoredWorkoutAnswer(
  heart: OverviewHeartWorkoutSnapshot | undefined,
  /** Until the charts are `ready`, their own snapshot decides what is shown. */
  charts: string,
) {
  const settled = charts === 'ready';
  const [shown, setShown] = useState<OverviewWorkoutAnswer | 'stale'>();
  const ready = useAppRuntimeActive();
  const answered = heart?.answered;
  const stale = shown === 'stale';
  const same =
    shown !== 'stale' &&
    shown?.scope === answered?.answer.scope &&
    shown?.bpm === answered?.answer.bpm;
  useEffect(() => {
    if (!ready || same || (!answered && !stale)) return;
    let current = true;
    const settle = async () => {
      const database =
        answered?.database ??
        (await overviewWorkoutStorage().openLocalAgentMemoryDatabase());
      const answer = await settleWorkoutAnswer(
        database,
        answered,
        () => current,
      );
      if (current && settled) setShown(answer);
    };
    // Without the write the next start reads as with nothing stored.
    settle().catch(() => {});
    return () => {
      current = false;
    };
  }, [answered, ready, same, settled, stale]);
  const stored = useContext(StartupOverviewContext)?.stored;
  const show = useCallback(
    (snapshot?: SelectedOverviewSnapshot) => {
      setShown(snapshot?.workoutAnswer);
      if (snapshot?.beside) stored?.offer(snapshot.beside);
    },
    [stored],
  );
  return [shown === 'stale' ? undefined : shown, show] as const;
}
