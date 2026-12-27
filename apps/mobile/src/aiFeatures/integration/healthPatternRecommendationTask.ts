import type { TaskResponderContract } from '@orot/agent-runtime';
import {
  healthPatternPlanById,
  healthPatternPlanFor,
} from '../../healthEvidence/healthContext/healthPatternCatalog';
import {
  eligibleHealthPatternPlans,
  type HealthPatternRecommendationSummary,
} from '../../healthEvidence/healthContext/healthPatternEligibility';

import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';

import {
  admittedQuestion,
  questionTokens,
  type SuggestedHealthPatternPlan,
} from './healthPatternQuestionWording';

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

/** Suggestions choose a relationship and optionally supply a bounded question structure, never a clinical answer. The app independently validates availability before displaying it. */
export function patternRecommendationTask(summary: ReadySummary):
  | {
      readonly request: string;
      readonly task: TaskResponderContract<
        readonly SuggestedHealthPatternPlan[]
      >;
    }
  | undefined {
  // Never serialize the original aggregate or its comparable-pair counts.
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
  function parse(
    value: unknown,
  ): readonly SuggestedHealthPatternPlan[] | undefined {
    if (
      !object(value) ||
      Object.keys(value).join(',') !== 'plans' ||
      !Array.isArray(value.plans) ||
      value.plans.length > maxProposals
    )
      return;
    const plans = new Map<string, SuggestedHealthPatternPlan>();
    for (const raw of value.plans) {
      if (
        !object(raw) ||
        Object.keys(raw)
          .filter(key => key !== 'questionAst')
          .sort()
          .join(',') !== tupleKeys.join(',')
      )
        continue;
      const plan = healthPatternPlanFor(
        raw.exposure,
        raw.outcome,
        raw.alignment,
        raw.group,
      );
      if (!plan || !admittedIds.has(plan.id)) continue;
      const questionAst = admittedQuestion(raw.questionAst);
      // Invalid wording cannot promote a tuple. A later valid structure may
      // refine a duplicate bare plan, without creating a second question.
      if (
        'questionAst' in raw &&
        (!questionAst || plan.group === 'observed_nights')
      )
        continue;
      const prior = plans.get(plan.id);
      if (prior && (prior.questionAst || !questionAst)) continue;
      plans.set(
        plan.id,
        questionAst ? Object.freeze({ ...plan, questionAst }) : plan,
      );
    }
    return [...plans.values()];
  }

  return {
    request: proposalRequest,
    task: {
      taskType: 'health_pattern_recommendation',
      taskVersion: '3',
      providerDefaultReportOutput: true,
      nativeEvidenceProgress: 'until_unchanged',
      systemPrompt:
        'Suggest up to six question plans by combining available observation metrics, alignment and grouping. Prefer diverse topics. For comparisons, compose a questionAst with comparison and outcome in either order, then difference or similarity. Omit questionAst for observed_nights, a recorded sleep average only. The app fills in the exact metrics, time and grouping. No other prose, names, numerical findings, clinical advice, diagnosis or causal claims. Offered tools read only the selected period; a read never makes an unavailable plan available. Empty plans is valid if none apply.',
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
              properties: {
                ...Object.fromEntries(
                  tupleKeys.map(key => [
                    key,
                    { type: 'string', enum: axes[key] },
                  ]),
                ),
                questionAst: {
                  type: 'array',
                  minItems: 3,
                  maxItems: 3,
                  items: { type: 'string', enum: [...questionTokens] },
                },
              },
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
      // Citations are optional: a plan states no finding, and the app checks
      // each one against the period's eligible plans before showing it.
      validateResult(value) {
        const plans = parse(value);
        return plans
          ? { status: 'valid', value: plans }
          : {
              status: 'invalid',
              reason: 'Expected only bounded question plans.',
            };
      },
    },
  };
}
