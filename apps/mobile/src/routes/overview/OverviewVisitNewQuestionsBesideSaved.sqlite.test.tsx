import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import type { visitHealthFixture } from '../../agent/visitQuestions/testSupport/healthContextFixture';
import { now } from '../../agent/visitQuestions/testSupport/persistenceFixtures';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { defaultVisitQuestionRouteOperations } from '../../aiFeatures/integration/visitQuestionsRouteOperations';
import { saveVisitQuestionRoute } from '../../aiFeatures/integration/visitQuestionsRouteSave';
import { installFingerprint } from '../../storage/testSupport/vectorStore';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { expectVisitAfterRestart } from './testSupport/overviewVisitRestart';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { health, questions, read } from './testSupport/visitReplyScripts';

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
const generated = '수면 중 깨어나는 변화는 다음 진료에서 어떻게 설명할까요?';
const other = '심박수 기록은 다음 진료에서 어떻게 확인하면 좋을까요?';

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

/** A heart rate in the period that the reads cover: a second topic, which is
 * evidence of its own question only. */
const putHeartRate = (f: Fixture, amount: number) =>
  f.records.put('health_observation', {
    ...healthObservation('heart-rate', 'heart_rate', '2026-10-01T01:00:00Z'),
    value: { kind: 'quantity', amount, unit: 'count/min' },
  });

/** One reply with two new questions, each citing its own topic. */
function twoQuestions() {
  const reply = JSON.parse(questions('evidence-1').text);
  const [first] = reply.value.questions;
  reply.value.questions.push({
    ...first,
    questionText: other,
    evidenceIds: ['evidence-2'],
  });
  reply.citations = ['evidence-1', 'evidence-2'];
  return { text: JSON.stringify(reply) };
}

describe.each(visitModelKinds)('%s', model => {
  test.each([false, true])(
    'fails the whole generation when one of two new questions changed: %s',
    async changed => {
      const result = await pressCreateVisitQuestions({
        model,
        savedQuestion: true,
        replies: [
          { calls: [health({ topics: ['sleep'] })] },
          { calls: [health({ topics: ['measurements'] })] },
          twoQuestions(),
        ],
        beforeCreate: f => putHeartRate(f, 71),
        async afterAnswer(f) {
          if (changed) await putHeartRate(f, 91);
        },
        async afterCreate({ f, store }) {
          const { sessions, activeId } = store.getSnapshot();
          const visit = sessions
            .find(item => item.id === activeId)!
            .messages.at(-1)!.visitQuestions!;
          const own = visit.review.items.filter(
            item => item.origin === 'candidate',
          );
          expect(own.map(item => item.question.questionText)).toEqual([
            generated,
            other,
          ]);
          const { signal } = new AbortController();
          const valid = await Promise.all(
            own.map(item =>
              visit.validateSource(item.question.citations[0]!, signal),
            ),
          );
          expect(valid.filter(Boolean)).toHaveLength(changed ? 1 : 2);
          if (changed) {
            await visitCard.failedGeneration(true);
            expect(screen.queryByText(generated)).toBeNull();
            expect(screen.queryByText(other)).toBeNull();
          } else {
            await visitCard.generated(generated);
            await visitCard.generated(other);
          }
          expect(screen.getByText(f.question.questionText)).toBeVisible();
        },
      });
      expect(result.outcome).toMatchObject({ status: 'answer' });
    },
  );

  test('keeps a new question that was saved on the card after a restart', async () => {
    // The production save. Only its lazy import is replaced, which Jest cannot run.
    jest
      .spyOn(defaultVisitQuestionRouteOperations, 'save')
      .mockImplementation(input =>
        saveVisitQuestionRoute(input, async () =>
          require('../../agent/visitQuestions/localContext'),
        ),
      );
    await pressCreateVisitQuestions({
      model,
      savedQuestion: true,
      replies: [read, questions()],
      async afterCreate(scene) {
        const { f } = scene;
        const [before] = await f.records.list('visit_question');
        await visitCard.generated(generated);
        await fireEvent.press(screen.getByTestId('inline-visit-select-1'));
        await fireEvent.press(screen.getByTestId('inline-visit-save'));
        await waitFor(async () =>
          expect(await f.records.list('visit_question')).toHaveLength(2),
        );
        expect(await f.records.list('visit_question')).toContainEqual(before);
        await expectVisitAfterRestart(scene, {
          home: [f.question.questionText, generated],
          conversation: [],
        });
      },
    });
  });

  test('keeps both questions through app switch, background and lock', async () => {
    const listeners = new Set<(phase: AppStateStatus) => void>();
    jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((event, listener) => {
        if (event === 'change') listeners.add(listener);
        return { remove: () => listeners.delete(listener) } as never;
      });
    await pressCreateVisitQuestions({
      model,
      savedQuestion: true,
      replies: [read, questions()],
      // One more night in the period that the saved question cites.
      beforeCreate: f =>
        f.records.put('health_observation', {
          ...f.observation,
          id: 'added-night',
          effectiveAt: '2026-10-03T01:10:00Z',
          endedAt: '2026-10-03T01:20:00Z',
        }),
      async afterCreate({ f, emit }) {
        await visitCard.generated(generated);
        expect(listeners.size).toBeGreaterThan(0);
        const shown = [generated, f.question.questionText].map(text =>
          screen.getByText(text),
        );
        const card = JSON.stringify(screen.toJSON());
        const unchanged = () => {
          for (const node of shown) {
            expect(screen.getByText(node.props.children)).toBe(node);
            expect(node).toBeVisible();
          }
          expect(JSON.stringify(screen.toJSON())).toBe(card);
        };
        const move = async (phase: AppStateStatus) => {
          await act(async () => {
            AppState.currentState = phase;
            for (const listener of [...listeners]) listener(phase);
            emit({ kind: phase === 'active' ? 'foreground' : 'phase' });
          });
          unchanged();
        };
        const lock = async (available: boolean) => {
          await act(async () => emit({ kind: 'protectedData', available }));
          unchanged();
        };
        await move('inactive');
        await move('active');
        await move('inactive');
        await move('background');
        await lock(false);
        await lock(true);
        await move('active');
      },
    });
  });
});
