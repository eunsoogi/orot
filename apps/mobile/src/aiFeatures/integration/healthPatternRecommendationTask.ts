import type { TaskResponderContract } from '@orot/agent-runtime';
import {
  healthPatternPlanById,
  healthPatternPlanFor,
  type HealthPatternPlan,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../../healthEvidence/healthContext/healthPatternEligibility';

import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';

const maxProposals = 6;
const tupleKeys = ['alignment', 'exposure', 'group', 'outcome'] as const;
const proposalRequest =
  'Propose questions that compare the available observations.';

type ReadySummary = Extract<
  HealthPatternRecommendationSummary,
  { status: 'ready' }
>;

function object(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function unique<T extends string>(items: readonly T[]): T[] {
  return [...new Set(items)].sort();
}

/** Suggestions choose a relationship, never a clinical answer or a user-facing
 * sentence. The app independently validates availability before displaying it. */
export function patternRecommendationTask(summary: ReadySummary):
  | {
      readonly request: string;
      readonly task: TaskResponderContract<readonly HealthPatternPlan[]>;
    }
  | undefined {
  // Never serialize the original aggregate or its comparable-pair counts.
  if (summary.availability.length > 512) return;
  const availablePlans = summary.availability.flatMap(({ planId }) => {
    const plan = healthPatternPlanById(planId);
    return plan ? [plan] : [];
  });
  const eligible = eligibleHealthPatternPlans(summary, availablePlans);
  if (!eligible.length) return;
  const admittedIds = new Set(eligible.map(plan => plan.id));
  const axes = {
    exposure: unique(eligible.map(plan => plan.exposure)),
    outcome: unique(eligible.map(plan => plan.outcome)),
    alignment: unique(eligible.map(plan => plan.alignment)),
    group: unique(eligible.map(plan => plan.group)),
  };
  const { from, to, formatter } = validateHealthContextWindow(summary.window);
  const window = {
    fromInclusive: new Date(from).toISOString(),
    toExclusive: new Date(to).toISOString(),
    timeZone: formatter.resolvedOptions().timeZone,
  };
  function parse(value: unknown): readonly HealthPatternPlan[] | undefined {
    if (
      !object(value) ||
      Object.keys(value).join(',') !== 'plans' ||
      !Array.isArray(value.plans) ||
      value.plans.length > maxProposals
    )
      return;
    const plans = new Map<string, HealthPatternPlan>();
    for (const raw of value.plans) {
      if (
        !object(raw) ||
        Object.keys(raw).sort().join(',') !== tupleKeys.join(',')
      )
        continue;
      const plan = healthPatternPlanFor(
        raw.exposure,
        raw.outcome,
        raw.alignment,
        raw.group,
      );
      if (plan && admittedIds.has(plan.id)) plans.set(plan.id, plan);
    }
    return [...plans.values()];
  }

  return {
    request: proposalRequest,
    task: {
      taskType: 'health_pattern_recommendation',
      taskVersion: '1',
      systemPrompt:
        'Suggest up to six question plans by combining available observation metrics, alignment and grouping. Return only typed plans, no names, prose, numerical findings, clinical advice, diagnosis, or causal claims. Use no tools and cite nothing. Empty plans is valid if none apply.',
      resultSchema: {
        type: 'object',
        additionalProperties: false,
        required: ['plans'],
        properties: {
          plans: {
            type: 'array',
            maxItems: maxProposals,
            items: {
              type: 'object',
              additionalProperties: false,
              required: [...tupleKeys],
              properties: Object.fromEntries(
                tupleKeys.map(key => [
                  key,
                  { type: 'string', enum: axes[key] },
                ]),
              ),
            },
          },
        },
      },
      createMessages: () => [
        {
          role: 'user',
          content: JSON.stringify({ request: proposalRequest, window, axes }),
        },
      ],
      isEvidenceIndependentResult: value => parse(value) !== undefined,
      validateResult(value, _input, citations) {
        const plans = parse(value);
        return plans && !citations?.length
          ? { status: 'valid', value: plans }
          : {
              status: 'invalid',
              reason: 'Expected only bounded question plans.',
            };
      },
    },
  };
}
