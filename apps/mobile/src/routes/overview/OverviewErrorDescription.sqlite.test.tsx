// Synthetic records and replies only: each error says what failed, beside the work that it belongs to.
import './testSupport/OverviewConversationSurface.testHarness';
import '../../../test-support/mocks/conversationExecution';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthObservation } from '../../../../../packages/storage/__tests__/localQueryTestSupport';
import { t } from '../../i18n';
import { getRagConversationFailureCopy } from '../../ragConversation/copy';
import { currentFileConversationSender } from '../../ragConversation/currentFileConversationTurn';
import { answer as structuredAnswer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  expectOneError,
  withShownReport,
} from './testSupport/shownReportFixture';

registerOverviewNativeSceneFixture();

const toolLogFailed = t('ragConversation.conversation.toolActivitySaveFailed');
const toolEvent = (status: 'started' | 'completed') => ({
  version: 1 as const,
  operationRunId: 'run',
  callId: 'tool-1',
  toolName: 'local-personal-records',
  order: 1,
  status,
  inputSummary: { sourceKind: 'personal_record' as const },
  sources: [],
});

describe('what an error on Overview says has failed', () => {
  const originalAppState = AppState.currentState;
  beforeEach(() => {
    AppState.currentState = 'active';
  });
  afterEach(() => {
    AppState.currentState = originalAppState;
  });

  test('a new report that succeeded is not called a failure when its activity cannot be stored', () =>
    withShownReport(async ({ api, create, sendNext, stock }) => {
      jest
        .spyOn(api.storage, 'appendToolEvent')
        .mockRejectedValue(new Error('synthetic activity write'));
      sendNext((question, history, signal, observer, entry) => {
        observer?.onToolEvent?.(toolEvent('started'));
        observer?.onToolEvent?.(toolEvent('completed'));
        return stock(question, history, signal, observer, entry);
      });
      await create();
      await waitFor(() => expectOneError('card', toolLogFailed));
      expect(screen.getByText(structuredAnswer.observations)).toBeVisible();
    }));

  test('an ordinary reply keeps its own activity error out of the report card', () =>
    withShownReport(async ({ api, store, id }) => {
      jest
        .spyOn(api.storage, 'appendToolEvent')
        .mockRejectedValue(new Error('synthetic activity write'));
      await act(async () => {
        store.setDraft(id, 'Synthetic ordinary question');
        await store.send(id, async (_question, _history, _signal, observer) => {
          observer?.onToolEvent?.(toolEvent('started'));
          observer?.onToolEvent?.(toolEvent('completed'));
          return { status: 'answer', answer: 'Synthetic reply', citations: [] };
        });
      });
      await waitFor(() => expectOneError('floating', toolLogFailed));
    }));

  test('a save retry that its changed source blocks is a save error', () =>
    withShownReport(async ({ f, create, row }) => {
      const transaction = f.database.transaction.bind(f.database);
      let failNext = true;
      jest.spyOn(f.database, 'transaction').mockImplementation(work =>
        transaction(tx =>
          work({
            ...tx,
            execute(query, params) {
              if (
                failNext &&
                /INSERT INTO conversation_artifacts\b/u.test(query)
              ) {
                failNext = false;
                throw new Error('synthetic write failure');
              }
              return tx.execute(query, params);
            },
          }),
        ),
      );
      await create();
      expect(screen.getAllByTestId('rag-conversation-error')).toHaveLength(1);
      expect(screen.getByTestId('rag-conversation-error')).toHaveTextContent(
        t('ragConversation.conversation.answerSaveFailed'),
      );
      await f.repository.put('health_observation', {
        ...healthObservation(
          'synthetic-changed-before-retry',
          'heart_rate',
          '2026-10-03T12:00:00Z',
        ),
        ingestedAt: '2026-10-04T00:00:00Z',
      });
      await act(async () => {
        await fireEvent.press(
          screen.getByRole('button', {
            name: t('ragConversation.conversation.retrySave'),
          }),
        );
      });
      await waitFor(() => expect(row().unsavedCount).toBe(0));
      expectOneError(
        'card',
        t('ragConversation.conversation.answerSaveSourceChanged'),
      );
    }));

  test('a failed file question stays with the conversation', () =>
    withShownReport(async ({ store, id, row }) => {
      const text = 'Synthetic file question';
      await act(async () => {
        store.setDraft(id, text);
      });
      await act(async () => {
        await store.send(
          id,
          currentFileConversationSender(
            async () => ({ status: 'failure', kind: 'provider_internal' }),
            { text, editRevision: row().draftEditRevision ?? 0 },
          ),
        );
      });
      expectOneError(
        'floating',
        getRagConversationFailureCopy('provider_internal'),
      );
    }));

  test('a conversation that could not be deleted is not a failed analysis', () =>
    withShownReport(async ({ store, id, row, api }) => {
      jest
        .spyOn(api.storage, 'removeOwnedSession')
        .mockRejectedValue(new Error('synthetic hide failure'));
      await act(async () => {
        await store.remove(id);
      });
      expect(row()).toMatchObject({
        errorKind: 'session',
        errorIntent: 'conversation',
      });
      expectOneError(
        'floating',
        t('ragConversation.conversation.deleteFailed'),
      );
    }));

  test.each([
    ['an ordinary question', 'Synthetic ordinary question', 'floating'],
    ['a report request', t('conversationIntent.possibilities'), 'card'],
  ] as const)(
    '%s that cannot continue after a restart keeps its own place',
    (_name, question, place) =>
      withShownReport(
        async ({ store, id }) => {
          await act(async () => {
            await store.resumeCold(id, 'interrupted');
          });
          expectOneError(place, getRagConversationFailureCopy('unavailable'));
        },
        {
          // A sent report would take the place of the same interrupted question.
          withoutReport: true,
          restoreSessionPage: async () => ({
            turns: [
              {
                question,
                answer: '',
                preview: 'Synthetic preview',
                interrupted: true,
                coldResume: { attempt: 0 },
                toolMessageId: 'interrupted',
                citations: [],
              },
            ],
            taskCards: [],
            nextCursor: null,
          }),
          coldResume: {
            inspect: async () => undefined,
            sourcesChanged: async () => false,
          } as never,
        },
      ),
  );
});
