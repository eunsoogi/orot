import type { Appointment } from '@orot/domain';
import type { VisitQuestionEvidenceItem } from '../agent/visitQuestions/taskContract';
import type { InlineVisitReview } from '../nextVisitQuestions/inlineVisitReview';

/** A Home-generated turn may remain in Conversation after its screen leaves.
 * This process-local receipt governs Home display only, never stored data,
 * Conversation rendering, source access or provider permissions. */
export type OverviewVisitQuestionAdmission = Readonly<{
  status(): 'pending' | 'verified' | 'rejected' | 'retired';
}>;

/** In-memory review is owned by one answer; source validation remains tied to its generation. */
export interface ConversationVisitQuestions {
  readonly appointment: Appointment;
  readonly review: InlineVisitReview<VisitQuestionEvidenceItem>;
  readonly overviewAdmission?: OverviewVisitQuestionAdmission;
  readonly validateSource: (
    reference: VisitQuestionEvidenceItem,
    signal: AbortSignal,
  ) => Promise<boolean>;
  /** A saved turn restores its original candidates and the current saved question list. */
  readonly restoredFromSnapshot?: boolean;
  readonly restorationNotice?: string;
  readonly restorationWarning?: boolean;
  /** Frozen IDs of the restored list; newly committed candidates cannot inherit its notice. */
  readonly restorationQuestionIds?: readonly string[];
  /** Set when the generated answer turn could not be persisted locally. */
  readonly answerNotStored?: true;
  /** Set when a tool activity or tool-source row for this turn failed to persist. */
  readonly toolActivityNotStored?: true;
}

export function isVisitDraftNotStored(
  visit: Pick<
    ConversationVisitQuestions,
    'answerNotStored' | 'toolActivityNotStored'
  >,
): boolean {
  return Boolean(visit.answerNotStored || visit.toolActivityNotStored);
}

export type OverviewVisitFailureState = Readonly<{
  appointmentId: string;
  messageId?: number;
  text: string;
  bubbleDismissed?: true;
}>;

export function visitQuestionsForAnswer(
  visit: ConversationVisitQuestions | undefined,
  retentionUnavailable?: boolean,
) {
  return visit && retentionUnavailable
    ? { ...visit, answerNotStored: true as const }
    : visit;
}

/** Marks the live visit draft matching `responseId` when tool persistence failed. */
export function markVisitToolActivityNotStored<
  T extends {
    readonly id: number;
    readonly role: string;
    readonly visitQuestions?: ConversationVisitQuestions;
  },
>(messages: readonly T[], responseId: number): readonly T[] | undefined {
  if (
    !messages.some(
      message =>
        message.id === responseId &&
        message.role === 'assistant' &&
        Boolean(message.visitQuestions),
    )
  )
    return undefined;
  return messages.map(message =>
    message.id === responseId &&
    message.role === 'assistant' &&
    message.visitQuestions
      ? {
          ...message,
          visitQuestions: {
            ...message.visitQuestions,
            toolActivityNotStored: true as const,
          },
        }
      : message,
  );
}

/** Applies unresolved tool-activity error and marks any matching visit draft. */
export function flushUnresolvedVisitToolActivity<
  T extends {
    readonly id: number;
    readonly role: string;
    readonly visitQuestions?: ConversationVisitQuestions;
  },
>(
  session: { readonly messages: readonly T[] },
  responseId: number,
  warning: Record<string, unknown> | undefined,
): Record<string, unknown> | undefined {
  const messages = markVisitToolActivityNotStored(session.messages, responseId);
  return warning || messages
    ? { ...warning, ...(messages && { messages }) }
    : undefined;
}

/** Capture legacy in-memory owners before the first edit changes item origins. */
export function restorationQuestionIds(
  visit: ConversationVisitQuestions,
): readonly string[] {
  return (
    visit.restorationQuestionIds ??
    visit.review.items.flatMap(item =>
      item.origin === 'saved' && item.question.identity
        ? [item.question.identity.id]
        : [],
    )
  );
}
