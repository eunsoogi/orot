import { useEffect } from 'react';
import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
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
  shown: OverviewWorkoutAnswer | 'stale' | undefined,
  /** The charts are shown; before that their own snapshot has the answer. */
  settled: boolean,
  stored: (answer: OverviewWorkoutAnswer | undefined) => void,
) {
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
        answered?.answer,
        () => current,
      );
      if (current && settled) stored(answer);
    };
    // Without the write the next start reads as with nothing stored.
    settle().catch(() => {});
    return () => {
      current = false;
    };
  }, [answered, ready, same, settled, stale, stored]);
}
