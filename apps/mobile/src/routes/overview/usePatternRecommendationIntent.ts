import { useCallback, useState } from 'react';
import type {
  HealthPatternReadOwner,
  HealthPatternWindowWeeks,
} from './healthPatternScreenTypes';

/** Only an explicit recommendation gesture is effective for this exact owner and period. */
export function usePatternRecommendationIntent({
  owned,
  active,
  weeks,
  setPeriod,
}: {
  readonly owned?: HealthPatternReadOwner;
  readonly active: () => boolean;
  readonly weeks: HealthPatternWindowWeeks;
  readonly setPeriod: (weeks: HealthPatternWindowWeeks) => void;
}) {
  const [intent, setIntent] = useState<{
    read: HealthPatternReadOwner;
    weeks: HealthPatternWindowWeeks;
  }>();
  const requested = !!owned && intent?.read === owned && intent.weeks === weeks;
  const setWeeks = useCallback(
    (next: HealthPatternWindowWeeks) => {
      if (!owned || !active() || next === weeks) return;
      setPeriod(next);
      // Period selection only refreshes local aggregate facts; it is not a model request.
      setIntent(undefined);
    },
    [active, owned, setPeriod, weeks],
  );
  const requestOtherQuestions = useCallback(() => {
    if (owned && active() && !requested) setIntent({ read: owned, weeks });
  }, [active, owned, requested, weeks]);
  // A late completion must not consume the user's next gesture.
  const finishRequest = useCallback(() => {
    setIntent(previous => (previous === intent ? undefined : previous));
  }, [intent]);
  return { requested, requestOtherQuestions, setWeeks, finishRequest };
}
