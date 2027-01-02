import type { Appointment } from '@orot/domain';
import { sameVisitAppointment } from '../agent/visitQuestions/visitAppointmentRevision';
import { restorationQuestionIds } from './conversationVisitQuestions';
import type { VisitQuestionEvidenceItem } from '../agent/visitQuestions/taskContract';
import type { InlineVisitReview } from '../nextVisitQuestions/inlineVisitReview';
import type { ConversationVisitQuestions } from './conversationVisitQuestions';
import type {
  ConversationSession,
  ConversationSessionOptions,
  ConversationSnapshot,
} from './conversationSessionTypes';

/** Reject late edits when their original session or message no longer owns the review. */
export function createConversationVisitReviewUpdater(
  snapshot: () => ConversationSnapshot,
  update: (id: number, change: Partial<ConversationSession>) => void,
  disposed: () => boolean,
) {
  return (
    id: number,
    messageId: number,
    review: InlineVisitReview<VisitQuestionEvidenceItem>,
    validateSource?: ConversationVisitQuestions['validateSource'],
  ) => {
    const session = snapshot().sessions.find(item => item.id === id);
    const message = session?.messages.find(item => item.id === messageId);
    if (
      disposed() ||
      !message?.visitQuestions ||
      message.visitQuestions.review.ownerKey !== review.ownerKey
    )
      return false;
    update(id, {
      messages: session!.messages.map(item =>
        item.id === messageId
          ? {
              ...item,
              visitQuestions: {
                ...message.visitQuestions!,
                restorationQuestionIds: restorationQuestionIds(
                  message.visitQuestions!,
                ),
                review,
                ...(validateSource ? { validateSource } : {}),
              },
            }
          : item,
      ),
    });
    return true;
  };
}

export function createVisitSessionActions(input: {
  snapshot: () => ConversationSnapshot;
  update: (id: number, change: Partial<ConversationSession>) => void;
  disposed: () => boolean;
  discardTurn: (id: number, toolMessageId: string) => void;
  retention?: ConversationSessionOptions['retention'];
}) {
  return {
    updateVisitQuestionReview: createConversationVisitReviewUpdater(
      input.snapshot,
      input.update,
      input.disposed,
    ),
    ...createVisitAppointmentHelpers(input),
  };
}

/** Updates an eligible edited appointment on its own draft without resetting review state. */
export function createVisitAppointmentHelpers(input: {
  snapshot: () => ConversationSnapshot;
  update: (id: number, change: Partial<ConversationSession>) => void;
  disposed: () => boolean;
  discardTurn: (id: number, toolMessageId: string) => void;
  retention?: ConversationSessionOptions['retention'];
}) {
  return {
    updateVisitAppointment(
      id: number,
      messageId: number,
      appointment: Appointment,
    ) {
      if (input.disposed()) return false;
      const session = input.snapshot().sessions.find(item => item.id === id);
      const message = session?.messages.find(item => item.id === messageId);
      if (
        !message?.visitQuestions ||
        !sameVisitAppointment(message.visitQuestions.appointment, appointment)
      )
        return false;
      input.update(id, {
        messages: session!.messages.map(item =>
          item.id === messageId && item.visitQuestions
            ? {
                ...item,
                visitQuestions: { ...item.visitQuestions, appointment },
              }
            : item,
        ),
      });
      return true;
    },
    async discardRemovedVisitTurn(
      id: number,
      messageId: number,
      appointmentId: string,
      artifactId?: string,
      toolMessageId?: string,
    ) {
      if (input.disposed()) return;
      const session = input.snapshot().sessions.find(item => item.id === id);
      if (session) {
        input.update(id, {
          messages: session.messages.filter(item => item.id !== messageId),
          ...(session.overviewVisitFailure?.appointmentId === appointmentId
            ? { overviewVisitFailure: undefined }
            : {}),
          ...(session.errorIntent === 'visit-questions' ? { error: '' } : {}),
        });
      }
      if (toolMessageId) input.discardTurn(id, toolMessageId);
      if (artifactId) {
        await input.retention?.discardRemovedVisitArtifact?.(
          id,
          artifactId,
          appointmentId,
        );
      }
    },
  };
}
