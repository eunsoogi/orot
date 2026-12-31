import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { sourcesOpen } from '../../aiFeatures/integration/testSupport/sourcesOpen';
import { screen } from '@testing-library/react-native';
import {
  addNight,
  generated,
  type Fixture,
} from './testSupport/overviewVisitChangedEvidenceFixture';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import type { createConversationSessions } from '../../ragConversation/conversationSessions';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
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
  expect(await sourcesOpen(registry, [citation!], signal)).toBe(false);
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

/** One change of the cited night. A deletion is announced as the app does. */
const changes = {
  added: (f: Fixture) => addNight(f),
  edited: (f: Fixture) =>
    f.records.put('health_observation', {
      ...f.observation,
      endedAt: '2026-10-01T03:00:00Z',
      value: { kind: 'text', text: '4' },
    }),
  async deleted(f: Fixture) {
    await f.records.delete('health_observation', f.observation.id);
    notifyLocalSourceDeleted('healthkit', new Set([f.observation.id]));
  },
};

describe.each(visitModelKinds)('%s', model => {
  // Every model reads the bounded 30-day window ahead of the first model call,
  // so a change before generation invalidates only the previously saved question.
  test.each([['before', '2026-10-03T01'] as const])(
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

  test.each([
    ['added', true],
    ['added', false],
    ['edited', false],
    ['deleted', true],
  ] as const)(
    'shows and keeps a new question whose own record was %s right after the answer (saved question: %s)',
    async (change, savedQuestion) => {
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
          await changes[change](f);
          if (savedQuestion) await expectSavedEvidenceChanged(f);
        },
        async afterCreate(scene) {
          const { f, storage } = scene;
          await visitCard.generated(generated);
          expect(screen.queryByText('결과를 준비하지 못했어요.')).toBeNull();
          expect(await f.records.list('visit_question')).toEqual(before);
          expect(await storage.listCompletionIdentities()).toHaveLength(1);
          if (change !== 'added')
            await expectVisitAfterRestart(scene, {
              home: savedQuestion ? [f.question.questionText] : [],
              conversation: [generated],
            });
        },
      });
    },
  );
});
