import { useEffect, useMemo, useRef, useState } from 'react';
import type { SuggestedHealthPatternPlan } from './healthPatternQuestionWording';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../../healthEvidence/healthContext/healthPatternEligibility';
import { selectHealthPatternQuestions } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import type { AiFeatureServices } from './featureServiceTypes';

type Recommend = NonNullable<AiFeatureServices['recommendHealthPatterns']>;

type Completed = {
  readonly summary: HealthPatternRecommendationSummary;
  readonly owner: () => boolean;
  readonly recommend: Recommend;
  readonly plans: readonly SuggestedHealthPatternPlan[];
};

const noPlans: readonly SuggestedHealthPatternPlan[] = [];

/** One current summary and route lifetime. No detail reads, result persistence,
 * new permission or provider selection. A synchronously available catalog is
 * shown throughout preparation, not replaced with a loading screen. */
export function useHealthPatternRecommendations({
  summary,
  isCurrent,
  recommend,
  retainOnInactive = false,
}: {
  readonly summary?: HealthPatternRecommendationSummary;
  /** A stable function bound to the current owner, not a boolean UI flag. */
  readonly isCurrent: () => boolean;
  readonly recommend?: Recommend;
  readonly retainOnInactive?: boolean;
}): readonly SuggestedHealthPatternPlan[] {
  const catalog = useMemo(
    () =>
      summary
        ? selectHealthPatternQuestions(eligibleHealthPatternPlans(summary))
        : noPlans,
    [summary],
  );
  const [completed, setCompleted] = useState<Completed>();
  const attempted = useRef<
    Pick<Completed, 'summary' | 'recommend'> | undefined
  >(undefined);

  const matching =
    completed?.summary === summary && completed?.recommend === recommend;
  const settled = retainOnInactive && matching;
  useEffect(() => {
    if (summary?.status !== 'ready' || !recommend || !isCurrent() || settled)
      return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isCurrent();
    // Deferring launch one turn also cancels development effect replay without
    // starting a second provider operation or withholding local suggestions.
    Promise.resolve()
      .then(async () => {
        if (!current()) return;
        // A paused owner never resends an already-dispatched explicit request.
        if (
          retainOnInactive &&
          attempted.current?.summary === summary &&
          attempted.current.recommend === recommend
        )
          return;
        if (retainOnInactive) attempted.current = { summary, recommend };
        const plans = await recommend({
          summary,
          isCurrent: current,
          signal: controller.signal,
        });
        if (current())
          setCompleted({ summary, owner: isCurrent, recommend, plans });
      })
      .catch(() => {
        // Preparation is optional; retain the deterministic current catalog.
      });
    return () => controller.abort();
  }, [isCurrent, recommend, retainOnInactive, settled, summary]);

  if (!retainOnInactive && !isCurrent()) return noPlans;
  return completed &&
    matching &&
    (retainOnInactive || completed.owner === isCurrent)
    ? completed.plans
    : catalog;
}
