import { maximumQuestionCategories } from '../../healthEvidence/healthContext/healthPatternQuestionSelection';
import { providerFailureKind } from '../../ragConversation/outcome';
import type {
  HealthPatternComposerTurn,
  PatternComposerOrigin,
} from '../../ragConversation/healthPatternComposerTurn';
import type {
  HealthPatternScreenOutcome,
  HealthPatternScreenOwner,
  HealthPatternWindowWeeks,
  PreparedHealthPatternQuestion,
} from './healthPatternScreenTypes';

/** Free-form can address only an already rendered question in the exact period.
 * The same selected action publishes the protected result and retains its exact app-formatted text. */
export function capturePatternComposerTurn(input: {
  readonly window: HealthPatternScreenOwner['windows'][number];
  readonly isCurrent: () => boolean;
  readonly launch: (
    question: PreparedHealthPatternQuestion,
    weeks: HealthPatternWindowWeeks,
    parent: {
      signal: AbortSignal;
      isCurrent: () => boolean;
      origin: PatternComposerOrigin;
    },
  ) => Promise<HealthPatternScreenOutcome>;
}): HealthPatternComposerTurn | undefined {
  if (!input.isCurrent()) return;
  const questions = input.window.questions.filter(q => !q.insufficientData);
  if (
    !questions.length ||
    questions.length > maximumQuestionCategories ||
    new Set(questions.map(q => q.plan.id)).size !== questions.length
  )
    return;
  return {
    isCurrent: input.isCurrent,
    weeks: input.window.weeks,
    planIds: Object.freeze(questions.map(q => q.plan.id)),
    async select(id, signal, isCurrent, origin) {
      const selected = questions.find(q => q.plan.id === id);
      // The screen offers the question. Once started, only a stop ends it.
      const active = () =>
        !signal.aborted &&
        input.isCurrent() &&
        isCurrent() &&
        !!selected &&
        selected.plan.id === id &&
        input.window.questions.includes(selected);
      if (!selected || !active())
        return { status: 'failure', kind: 'cancelled' };
      const outcome = await input.launch(selected, input.window.weeks, {
        signal,
        isCurrent: () => !signal.aborted,
        origin,
      });
      if (signal.aborted || outcome.status === 'cancelled')
        return { status: 'failure', kind: 'cancelled' };
      if (outcome.status === 'denied')
        return { status: 'failure', kind: 'consent_required' };
      if (outcome.status === 'failed')
        return {
          status: 'failure',
          kind: outcome.kind ?? 'validation_failed',
        };
      if (outcome.status === 'model-unavailable')
        return {
          status: 'failure',
          kind:
            providerFailureKind(outcome.providerErrorCode) ??
            'provider_unavailable',
        };
      if (outcome.status === 'non-comparable') return { status: 'no_evidence' };
      if (
        (outcome.status === 'ready' ||
          outcome.status === 'no-meaningful-difference') &&
        outcome.retainedAnswer
      )
        return {
          status: 'answer',
          answer: outcome.retainedAnswer,
          citations: [],
          healthPatternResult: true,
        };
      return { status: 'failure', kind: 'validation_failed' };
    },
  };
}
