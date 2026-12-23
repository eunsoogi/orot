import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import type { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createConversationArtifactDiscovery } from '../../aiFeatures/integration/conversationArtifactDiscovery';
import { createConversationSessionOptions } from '../../aiFeatures/integration/conversationSessionOptions';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { loadSavedVisitQuestionState } from '../../aiFeatures/integration/savedVisitQuestions';
import { openSavedGeneratedReportReferences } from '../../memory/openSavedGeneratedReportReferences';
import { theme } from '../../nextVisitQuestions/testSupport/fixtures';
import { ArchivedConversationVisitQuestions } from '../../ragConversation/ArchivedConversationVisitQuestions';
import { savedHistoryTranscript } from '../../ragConversation/conversationSavedHistoryDisplay';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { openLocalStorage } from '../../storage/secureDatabase';
import { withUnownedBookmarkCatalogFixture } from '../../storage/testSupport/unownedBookmarkCatalogFixture';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { questions, read } from './testSupport/visitReplyScripts';

jest.mock('../../memory/openSavedGeneratedReportReferences');
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').secureDatabaseMock(
    'openLocalStorage',
  ),
);
jest.mock('../../aiFeatures/integration/visitQuestionsContextLoader', () => ({
  loadVisitQuestionsContext: async () =>
    require('../../agent/visitQuestions/localContext'),
}));
jest.mock('../../agent/visitQuestions/localContext', () => ({
  prepareUpcomingVisitQuestionContext: jest.fn(),
}));

type Fixture = Awaited<ReturnType<typeof visitHealthFixture>>;
type AfterCreate = NonNullable<
  Parameters<typeof pressCreateVisitQuestions>[0]['afterCreate']
>;
const generated = '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';

const priorState = AppState.currentState;
beforeAll(installFingerprint);
beforeEach(() => {
  AppState.currentState = 'active';
  jest.useFakeTimers({ now: new Date(now) });
});
afterEach(() => {
  AppState.currentState = priorState;
  jest.useRealTimers();
  jest.restoreAllMocks();
});

/** One more night in the period that the saved question cites. */
const addNight = (f: Fixture, day = '2026-10-03T01') =>
  f.records.put('health_observation', {
    ...f.observation,
    id: 'added-night',
    effectiveAt: `${day}:10:00Z`,
    endedAt: `${day}:20:00Z`,
    value: { kind: 'text', text: '3' },
  });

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

/** Reopens the kept conversation as a new launch does: a new store and
 * registry, with only the database carried over. Conversation shows the new
 * questions from its history, and At a Glance shows the saved question. */
async function expectAfterRestart({
  f,
  storage,
  loadLocalData,
  mount,
  leave,
}: Parameters<AfterCreate>[0]) {
  await leave();
  expect(screen.queryByText(generated)).toBeNull();
  jest
    .mocked(openSavedGeneratedReportReferences)
    .mockResolvedValue(withUnownedBookmarkCatalogFixture(storage));
  jest.mocked(openLocalStorage).mockResolvedValue(f.records as never);
  const registry = new LocalEvidenceReferenceRegistry();
  const data = {
    ...(await loadLocalData()),
    openConversationArtifactStorage: async () => storage,
  };
  const store = createConversationSessions(
    createConversationSessionOptions({
      registry,
      loadLocalData: async () => ({
        ...data,
        conversationArtifactDiscovery: async owner =>
          createConversationArtifactDiscovery({
            database: f.database,
            storage,
            registry: owner,
            data,
          }),
      }),
      loadSavedVisitQuestions: appointmentId =>
        loadSavedVisitQuestionState({
          appointmentId,
          records: f.records,
          sourceReader: data.repository,
          readHealthContext: f.read,
          registry,
        }),
    }),
  );
  const [session] = (await storage.listSessions()).items;
  const card = await mount(store);
  await act(async () => {
    await store.attachExisting(session!.id, session!.version, now);
  });
  await visitCard.saved(f.question.questionText);
  expect(screen.queryByText('결과를 준비하지 못했어요.')).toBeNull();
  await card.unmount();

  const { sessions, activeId } = store.getSnapshot();
  const restored = sessions.find(item => item.id === activeId)!;
  const history = await render(
    <ArchivedConversationVisitQuestions
      message={savedHistoryTranscript(
        restored.savedHistoryDisplay!,
        restored.messages,
      ).at(-1)!}
      sessionId={restored.id}
      store={store}
      theme={theme}
    />,
  );
  expect(await screen.findByText(generated)).toBeVisible();
  await history.unmount();
  store.dispose();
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
          await expectAfterRestart(scene);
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
        afterAnswer: f => addNight(f),
        async afterCreate({ f }) {
          await visitCard.failedGeneration(savedQuestion);
          expect(screen.queryByText(generated)).toBeNull();
          expect(await f.records.list('visit_question')).toEqual(before);
        },
      });
    },
  );
});
