import type {
  RagConversationObserver,
  RagConversationOutcome,
} from '../../ragConversation/service';
import type {
  HealthPatternComposerTurn,
  PatternComposerOrigin,
} from '../../ragConversation/healthPatternComposerTurn';
import { proposeConversationTemplate } from '../../ragConversation/conversationTemplateProposal';
import { t } from '../../i18n';

/** A proposal is only advice. Reprove this exact composer and original plan offer before any detail.
 * Resolves to undefined when the comparison lost its screen before it asked a model: the question
 * then gets the ordinary answer. After a request, nothing is asked a second time. */
async function resolveComposerHealthPattern(
  intent: string,
  input: {
    readonly admission: NonNullable<
      RagConversationObserver['modelTemplateAdmission']
    >;
    readonly owner: RagConversationObserver['templateProposalOwner'];
    readonly turn?: HealthPatternComposerTurn;
    readonly origin: PatternComposerOrigin;
    readonly signal: AbortSignal;
  },
): Promise<RagConversationOutcome | undefined> {
  const { admission, owner, turn, signal } = input;
  const { beforeModelRequest } = input.origin.observer;
  let asked = false;
  const origin: PatternComposerOrigin = {
    ...input.origin,
    observer: {
      ...input.origin.observer,
      beforeModelRequest() {
        if (beforeModelRequest?.() === false) return false;
        asked = true;
        return true;
      },
    },
  };
  const retired = () =>
    !asked &&
    !signal.aborted &&
    admission.current() &&
    (owner?.routing ?? owner)?.current()
      ? undefined
      : ({ status: 'failure', kind: 'cancelled' } as const);
  const current = () =>
    !signal.aborted &&
    admission.current() &&
    owner?.current() === true &&
    turn?.isCurrent() === true;
  if (
    !turn ||
    !owner ||
    !current() ||
    !(await owner.recheck(signal)) ||
    !current()
  )
    return retired();
  if (intent === 'health-pattern-clarify')
    return {
      status: 'answer',
      answer: t('healthPatterns.comparison.chooseQuestion'),
      citations: [],
    };
  const planId = intent.startsWith('health-pattern:')
    ? intent.slice('health-pattern:'.length)
    : '';
  if (!turn.planIds.includes(planId))
    return { status: 'failure', kind: 'validation_failed' };
  const outcome = await turn.select(planId, signal, current, origin);
  return current() ? outcome : retired();
}

/** Offer patterns to the existing proposal only on a current text composer send. */
export async function proposeOwnedComposerFeature(
  input: Parameters<typeof proposeConversationTemplate>[0],
) {
  const { observer, signal } = input;
  const admission = observer?.modelTemplateAdmission;
  const pattern =
    observer?.inputOrigin === 'composer' && !observer.photoInput
      ? observer.healthPatternComposerTurn
      : undefined;
  const turn = pattern?.isCurrent() === true ? pattern : undefined;
  const proposed = await proposeConversationTemplate({
    ...input,
    healthPatternPlanIds: turn?.planIds,
    healthPatternWeeks: turn?.weeks,
  });
  if (!proposed) return;
  const intent = proposed.intent;
  // A recommendation window may retire independently of the ordinary composer
  // while its existing router call is in flight. Do not dispatch that old offer.
  if (intent?.startsWith('health-pattern') && turn?.isCurrent() !== true)
    return { ...proposed, intent: 'ordinary' as const, runPattern: undefined };
  return intent?.startsWith('health-pattern') && admission && observer
    ? {
        ...proposed,
        runPattern: () =>
          resolveComposerHealthPattern(intent, {
            admission,
            owner: observer?.templateProposalOwner,
            signal,
            turn,
            origin: { request: input.question, observer },
          }),
      }
    : { ...proposed, runPattern: undefined };
}
