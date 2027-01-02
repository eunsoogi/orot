import type { Appointment } from '@orot/domain';
import { sameVisitAppointment } from '../../agent/visitQuestions/visitAppointmentRevision';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';

/** Opaque display identity only. Neither role is a grant to read or send. */
export type OverviewVisitDisplayReceipt =
  | Readonly<{ role: 'live_generated'; mountedSession: number; turnId: string }>
  | Readonly<{ role: 'saved_local_preview' }>;

export function selectOverviewVisitDisplayReceipt(input: {
  readonly pending: boolean;
  readonly access: boolean;
  readonly live?: { readonly mountedSession: number; readonly turnId: string };
  readonly savedPreviewVisible: boolean;
}): OverviewVisitDisplayReceipt | undefined {
  if (input.pending || !input.access) return;
  if (input.live)
    return {
      role: 'live_generated',
      mountedSession: input.live.mountedSession,
      turnId: input.live.turnId,
    };
  if (input.savedPreviewVisible) return { role: 'saved_local_preview' };
}

export function matchesGeneratedVisitDisplay(
  candidate: OverviewVisitDisplayReceipt | undefined,
  session: number,
  turnId: string,
) {
  return (
    candidate?.role === 'live_generated' &&
    candidate.mountedSession === session &&
    candidate.turnId === turnId
  );
}

/** Display key used by At a Glance editors, including unstored live drafts. */
export function overviewVisitMessageReceipt(message: DisplayMessage): string {
  return message.retainedTurnId ?? `unstored:${message.id}`;
}

export function latestOverviewVisitMessage(
  messages: readonly DisplayMessage[] | undefined,
  appointment: Appointment | null | undefined,
  admitted: (message: DisplayMessage) => boolean = () => true,
  options?: { readonly allowUnstored?: boolean },
) {
  if (!appointment) return undefined;
  return messages
    ?.slice()
    .reverse()
    .find(
      item =>
        admitted(item) &&
        item.visitQuestions &&
        // Calendar sync can write the same visit again under the shown questions.
        sameVisitAppointment(item.visitQuestions.appointment, appointment) &&
        (Boolean(item.retainedTurnId) || options?.allowUnstored === true) &&
        !item.savedHistoryDisplayOnly &&
        !item.visitQuestionsUnavailable &&
        !item.incomplete &&
        item.completion !== 'partial',
    );
}
