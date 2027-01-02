import '../../../test-support/mocks/conversationExecution';
import './testSupport/mockContextualOpening';
import { act, screen } from '@testing-library/react-native';
import { t } from '../../i18n';
import {
  addNight,
  generated,
  type Fixture,
} from './testSupport/overviewVisitChangedEvidenceFixture';
import * as visitRetention from '../../aiFeatures/integration/prepareConversationVisitRetention';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { visitCard } from './testSupport/overviewVisitCardAssertions';
import { pressCreateVisitQuestions } from './testSupport/overviewVisitReplyScene';
import { questions, read } from './testSupport/visitReplyScripts';
import { visitModelKinds } from './testSupport/syntheticVisitReplies';
import { expectVisitAfterRestart } from './testSupport/overviewVisitRestart';

describe.each(visitModelKinds)('%s', model => {
  describe.each([true, false])('saved question: %s', savedQuestion => {
    test.each(['before retention', 'after retention'] as const)(
      'rejects changed evidence %s through an intervening inactive phase',
      async boundary => {
        const app = captureOverviewAppState();
        let before: unknown;
        let fixture: Fixture | undefined;
        let changed = false;
        const change = async (f: Fixture) => {
          expect(changed).toBe(false);
          changed = true;
          await act(async () => {
            app.move('inactive');
            await addNight(f);
            app.move('active');
          });
        };
        const original = visitRetention.prepareConversationVisitRetention;
        if (boundary === 'before retention')
          jest
            .spyOn(visitRetention, 'prepareConversationVisitRetention')
            .mockImplementation(input => {
              const prepare = original(input);
              return async signal => {
                if (!fixture)
                  throw new Error('Missing mounted SQLite fixture.');
                await change(fixture);
                return prepare(signal);
              };
            });
        try {
          const result = await pressCreateVisitQuestions({
            model,
            savedQuestion,
            replies: [read, questions()],
            async beforeCreate(f) {
              fixture = f;
              before = await f.records.list('visit_question');
            },
            async afterAnswer(f) {
              if (boundary === 'after retention') await change(f);
            },
            async afterCreate(scene) {
              const { f, storage } = scene;
              expect(changed).toBe(true);
              // Only the late mutation happens after the accepted turn was retained.
              expect(await storage.listCompletionIdentities()).toHaveLength(
                boundary === 'after retention' ? 1 : 0,
              );
              expect(await f.records.list('visit_question')).toEqual(before);
              expect(screen.queryByText(generated)).toBeNull();
              if (boundary === 'before retention') {
                expect(
                  await visitCard
                    .card()
                    .findByText(t('ragConversation.failureStaleEvidence')),
                ).toBeVisible();
                const saved = visitCard
                  .card()
                  .queryByTestId('overview-saved-visit-questions');
                if (savedQuestion) expect(saved).toBeVisible();
                else expect(saved).toBeNull();
                expect(
                  visitCard
                    .card()
                    .getByRole('button', { name: '진료 질문 만들기' }),
                ).toBeEnabled();
              } else {
                await visitCard.failedGeneration(
                  savedQuestion,
                  'answerUnverified',
                );
              }
              if (model === 'on-device' && boundary === 'after retention') {
                await expectVisitAfterRestart(scene, {
                  home: savedQuestion ? [f.question.questionText] : [],
                  conversation: [],
                  homeAbsent: [generated],
                });
              }
            },
          });
          expect(result.outcome.status).toBe(
            boundary === 'after retention' ? 'answer' : 'failure',
          );
        } finally {
          app.restore();
        }
      },
    );

    test('publishes the unchanged question only once after background return', async () => {
      const app = captureOverviewAppState();
      let before: unknown;
      try {
        const result = await pressCreateVisitQuestions({
          model,
          savedQuestion,
          replies: [read, questions()],
          async beforeCreate(f) {
            before = await f.records.list('visit_question');
          },
          async afterAnswer() {
            await act(async () => {
              app.move('inactive');
              app.move('background');
              app.move('active');
            });
          },
          async afterCreate({ f, storage, wires }) {
            await visitCard.generated(generated);
            expect(screen.getAllByText(generated)).toHaveLength(1);
            expect(await storage.listCompletionIdentities()).toHaveLength(1);
            expect(await f.records.list('visit_question')).toEqual(before);
            if (savedQuestion)
              expect(screen.getByText(f.question.questionText)).toBeVisible();
            const shown = screen.getByText(generated);
            const calls = wires.length;
            await act(async () => {
              app.move('inactive');
              app.move('background');
              app.move('active');
            });
            expect(screen.getByText(generated)).toBe(shown);
            expect(wires).toHaveLength(calls);
          },
        });
        expect(result.outcome.status).toBe('answer');
      } finally {
        app.restore();
      }
    });
  });
});
