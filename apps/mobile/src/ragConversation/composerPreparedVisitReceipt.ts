import type { PreparedVisitReceipt } from '../aiFeatures/integration/prepareOwnedVisitQuestionFact';
import {
  bindLocalEncounterProtection,
  bindSentRequestProtection,
} from '../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from './conversationExecutionNative';
import type { DisplayMessage } from './conversationDisplayMessage';
import {
  latestOverviewVisitMessage,
  selectOverviewVisitDisplayReceipt,
} from '../routes/overview/overviewVisitDisplayReceipt';

type Lease = Readonly<{ id: string; version: number }>;

/** Freeze only identity from the shared conversation model, never editable
 * question text or Overview mount state. The retained lease still owns reads. */
export function createComposerPreparedVisitReceipt(input: {
  readonly mountedSession: number;
  readonly original: readonly DisplayMessage[];
  readonly messages: () => readonly DisplayMessage[] | undefined;
  readonly lease: () => Lease | undefined;
  readonly current: () => boolean;
}): PreparedVisitReceipt | undefined {
  const lease = input.lease();
  if (!lease) return;
  const select: PreparedVisitReceipt['select'] = appointment => {
    const turnId = latestOverviewVisitMessage(
      input.original,
      appointment,
    )?.retainedTurnId;
    if (!turnId) return;
    let retired = false;
    const current = () => {
      if (retired) return false;
      const freshLease = input.lease();
      retired =
        !input.current() ||
        freshLease?.id !== lease.id ||
        freshLease.version !== lease.version ||
        latestOverviewVisitMessage(input.messages(), appointment)
          ?.retainedTurnId !== turnId;
      return !retired;
    };
    if (!current()) return;
    return {
      mountedSession: input.mountedSession,
      sessionId: lease.id,
      sessionVersion: lease.version,
      turnId,
      appointment,
      current,
      orderQuestions(questions) {
        if (!current()) return;
        const items = latestOverviewVisitMessage(input.messages(), appointment)
          ?.visitQuestions?.review.items;
        if (!items || items.length !== questions.length) return;
        const retained = new Map(
          questions.map(question => [question.identity?.id, question] as const),
        );
        if (retained.has(undefined) || retained.size !== questions.length)
          return;
        // Consume each retained ID once. Only original validated questions may leave this boundary.
        const ordered: (typeof questions)[number][] = [];
        for (const { question: visible, origin } of items) {
          const id = visible.identity?.id;
          const expected = retained.get(id);
          if (
            origin !== 'candidate' ||
            !id ||
            !expected ||
            visible.questionText !== expected.questionText
          )
            return;
          retained.delete(id);
          ordered.push(expected);
        }
        return ordered;
      },
      displayReceipt() {
        return selectOverviewVisitDisplayReceipt({
          pending: false,
          access: current(),
          savedPreviewVisible: false,
          live: { mountedSession: input.mountedSession, turnId },
        });
      },
    };
  };
  return {
    select,
    openProtection() {
      if (!input.current()) return;
      return bindLocalEncounterProtection(
        conversationExecutionNative(),
        bindSentRequestProtection,
      )?.protectedDataAvailable;
    },
  };
}
