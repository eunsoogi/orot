import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { screen } from '@testing-library/react-native';
import {
  addNight,
  generated,
  type Fixture,
} from './testSupport/overviewVisitChangedEvidenceFixture';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import type { createConversationSessions } from '../../ragConversation/conversationSessions';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { expectVisitAfterRestart } from './testSupport/overviewVisitRestart';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { questions, read } from './testSupport/visitReplyScripts';

/** The saved citation no longer matches the records it was saved with. */
async function expectSavedEvidenceChanged(f: Fixture) {
  const registry = new LocalEvidenceReferenceRegistry();
  const saved = await loadSavedVisitQuestionState({
    appointmentId: f.prepared.appointment.id,
    records: f.records,
    readHealthContext: f.read,
    registry,
  });
  if (saved.status !== 'ready') throw new Error('Saved question unavailable.');
  const { signal } = new AbortController();
  const [citation] = saved.questions[0]!.citations;
  expect(await registry.revalidateEvidence([citation!], signal)).toBe(false);
}

/** The turn completed and the conversation holds both questions, whatever the
 * card on At a Glance shows. */
function expectInConversation(
  store: ReturnType<typeof createConversationSessions>,
  saved: string,
) {
  const { sessions, activeId } = store.getSnapshot();
  const session = sessions.find(item => item.id === activeId);
  expect(session?.error).toBe('');
  expect(
    session?.messages
      .at(-1)
      ?.visitQuestions?.review.items.map(item => [
        item.origin,
        item.question.questionText,
      ]),
  ).toEqual([
    ['saved', saved],
    ['candidate', generated],
  ]);
}

describe.each(visitModelKinds)('%s', model => {
  // The new question reads from 01:00 on October 1, so a night at 00:10 is
  // evidence of the saved question alone. The on-device run reads 30 days
  // ahead of the model, which makes every such night its own evidence too.
  test.each([
    ['before', '2026-10-03T01'] as const,
    ...(model === 'on-device' ? [] : [['during', '2026-10-01T00'] as const]),
  ])(
    'shows new questions when only the saved evidence changed %s generation',
    async (when, day) => {
      let before: unknown;
      const change = async (f: Fixture) => {
        before = await f.records.list('visit_question');
        await addNight(f, day);
        await expectSavedEvidenceChanged(f);
      };
      const result = await pressCreateVisitQuestions({
        model,
        savedQuestion: true,
        replies: [read, questions()],
        ...(when === 'before'
          ? { beforeCreate: change }
          : { afterAnswer: change }),
        async afterCreate(scene) {
          const { f, store } = scene;
          expectInConversation(store, f.question.questionText);
          await visitCard.generated(generated);
          expect(screen.getByText(f.question.questionText)).toBeVisible();
          expect(screen.queryByText('결과를 준비하지 못했어요.')).toBeNull();
          await expectVisitAfterRestart(scene, {
            home: [f.question.questionText],
            conversation: [generated],
          });
          expect(await f.records.list('visit_question')).toEqual(before);
        },
      });
      expect(result.outcome).toMatchObject({ status: 'answer' });
      // Showing a saved question gives none of it to the model.
      const sent = JSON.stringify(result.wires);
      expect(sent).not.toContain('이 기간에 관찰된 기록의 변화');
      expect(sent).not.toContain('기간별 건강 기록을 함께');
    },
  );

  test.each([true, false])(
    'refuses a new question whose own records changed (saved question: %s)',
    async savedQuestion => {
      let before: unknown;
      await pressCreateVisitQuestions({
        model,
        savedQuestion,
        replies: [read, questions()],
        async beforeCreate(f) {
          before = await f.records.list('visit_question');
        },
        // The saved question cites the same night; it counts for the new one.
        async afterAnswer(f) {
          await addNight(f);
          if (savedQuestion) await expectSavedEvidenceChanged(f);
        },
        async afterCreate({ f }) {
          await visitCard.failedGeneration(savedQuestion);
          expect(screen.queryByText(generated)).toBeNull();
          expect(await f.records.list('visit_question')).toEqual(before);
        },
      });
    },
  );
});
