import { useEffect, useMemo, useState } from 'react';
import type { SuggestedHealthPatternPlan } from './healthPatternQuestionWording';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../../healthEvidence/healthContext/healthPatternEligibility';
import { selectHealthPatternQuestions } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import type { AiFeatureServices } from './featureServiceTypes';
import { supportsSelectedHealthPatternPlan } from './selectedPatternQuantityReader';

type Recommend = NonNullable<AiFeatureServices['recommendHealthPatterns']>;

type Completed = {
  readonly menu: object;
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
  menu = summary,
  isCurrent,
  recommend,
  onSettled,
  retainOnInactive = false,
}: {
  readonly summary?: HealthPatternRecommendationSummary;
  readonly menu?: object;
  /** A stable function bound to the current owner, not a boolean UI flag. */
  readonly isCurrent: () => boolean;
  readonly recommend?: Recommend;
  readonly onSettled?: () => void;
  readonly retainOnInactive?: boolean;
}): readonly SuggestedHealthPatternPlan[] {
  const catalog = useMemo(
    () =>
      summary
        ? selectHealthPatternQuestions(
            eligibleHealthPatternPlans(summary).filter(
              supportsSelectedHealthPatternPlan,
            ),
          )
        : noPlans,
    [summary],
  );
  const [completed, setCompleted] = useState<Completed>();
  useEffect(() => {
    if (!recommend || !isCurrent()) return;
    const controller = new AbortController();
    const current = () => !controller.signal.aborted && isCurrent();
    // Only a live, explicit request supplies a recommender. A failed or empty
    // response cannot remove an existing list or restore a previous period.
    Promise.resolve()
      .then(async () => {
        if (!current() || !menu || summary?.status !== 'ready') return;
        const plans = await recommend({
          summary,
          isCurrent: current,
          signal: controller.signal,
        });
        // The service returns the plain catalog on a denied or unusable
        // proposal. A retry must not erase a previous useful wording.
        if (
          current() &&
          plans.length &&
          (plans.length !== catalog.length ||
            plans.some(
              (plan, i) => plan.questionAst || plan.id !== catalog[i]?.id,
            ))
        )
          setCompleted({ menu, owner: isCurrent, recommend, plans });
      })
      .catch(() => {
        // Keep the current questions on optional provider failure.
      })
      .finally(() => {
        if (current()) onSettled?.();
      });
    return () => controller.abort();
  }, [catalog, isCurrent, menu, onSettled, recommend, summary]);

  if (!retainOnInactive && !isCurrent()) return noPlans;
  return summary &&
    completed &&
    completed.menu === menu &&
    (retainOnInactive ||
      (completed.owner === isCurrent && completed.recommend === recommend))
    ? completed.plans
    : catalog;
}
