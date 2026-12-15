import { fingerprint } from '../../aiFeatures/integration/evidenceUtils';
import { appointment } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createInlineVisitReview } from '../../nextVisitQuestions/inlineVisitReview';
import type { DisplayMessage } from '../../ragConversation/conversationDisplayMessage';
import { setup } from '../../storage/testSupport/conversationHistoryDisplayFixture';

export const questionText = '생성한 합성 진료 질문';
export const rationale = '이 질문의 합성 근거';
export const artifactId = 'visit-artifact';

export async function savedVisitQuestionFixture() {
  const f = await setup();
  await f.repository.put('appointment', appointment);
  // The stored appointment reference matches the original repository revision rather than a UI draft.
  const original = (await f.repository.get('appointment', appointment.id))!;
  const revision = fingerprint(original);
  const reference = {
    ...f.personal.reference,
    sourceId: appointment.id,
    evidenceId: appointment.id,
    sourceRevision: revision,
    evidenceRevision: revision,
  };
  const generated = {
    identity: { id: 'generated' },
    questionText,
    rationale,
    priority: 'important' as const,
    citations: [],
  };
  const saved = {
    ...generated,
    identity: { id: 'editable', expectedRevision: 'later' },
    questionText: '편집된 목록의 다른 질문',
  };
  const value = await f.save(artifactId, {
    sources: [
      {
        reference,
        records: [{ kind: 'appointment', id: appointment.id, revision }],
      },
    ],
    visitQuestions: {
      appointmentId: appointment.id,
      source: reference,
      candidates: [generated],
    },
  });
  const message: DisplayMessage = {
    id: 1,
    role: 'assistant',
    content: value.answer,
    retainedTurnId: artifactId,
    visitQuestions: {
      appointment: original,
      review: createInlineVisitReview(
        'live',
        [saved],
        [generated],
        [],
        () => generated.identity.id,
      ),
      validateSource: async () => true,
    },
  };
  return { ...f, value, message };
}
