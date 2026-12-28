import '../../../../test-support/mocks/localStorage';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { providerSuccess } from '@orot/model-runtime';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import {
  recoverConversationHealthHistory,
  recoverConversationHealthHistoryResult,
} from '../../../storage/recoverConversationHealthHistory';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { resumeColdRagConversation } from '../resumeColdRagConversation';
import {
  coldHistorySession,
  coldHistoryTurn,
  historyActionReply,
  startColdHistory,
} from '../testSupport/coldHistoryActionFixture';
import { mockProcessIdentity } from '../testSupport/conversationNativeFixtures';

const nativeProcess = mockProcessIdentity();
afterAll(() => nativeProcess.restore());

/** The app was ended and Continue was pressed. The continued answer stores one history and is left
 * at the question for the next one, which no saved copy could continue. */
test.each([true, false])(
  'a continued answer keeps such a decision open while the app is away (returned: %s)',
  async returned => {
    nativeProcess.set('11111111-1111-4111-8111-111111111111');
    await withMigratedDatabase(async ({ database }) => {
      const session = await coldHistorySession(database);
      const { storage, owner, question } = session;
      const prior = {
        id: 'prior',
        question: '지난달 기침을 한 것 같아요.',
        answer: '확인했습니다.',
      };
      await database.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          prior.id,
          'session',
          '2026-11-14T00:00:00.000Z',
          JSON.stringify(prior),
        ],
      );
      const { f, signal } = await startColdHistory(database, session);
      const save = jest.fn((input, current) =>
        saveConversationHealthHistory(database, input, current),
      );
      f.local.data.saveConversationHistory = save;
      f.local.data.recoverConversationHistory = (input, current) =>
        recoverConversationHealthHistory(database, input, current);
      f.local.data.recoverConversationHistoryResult = (input, current) =>
        recoverConversationHealthHistoryResult(database, input, current);
      let calls = 0;
      const generate = jest.fn(async () => {
        calls += 1;
        return calls === 2
          ? providerSuccess({
              text: '',
              finishReason: 'tool_calls' as const,
              toolCalls: [
                {
                  id: 'second-action-call',
                  name: 'save-past-health-history',
                  arguments: { userMessage: prior.question },
                },
              ],
            })
          : historyActionReply(calls, question);
      });
      const observer = {
        retentionSession: { id: 'session', version: 0 },
        retentionRequestId: 'request',
        retainedHistory: [prior],
        confirmHistorySave: jest.fn(async () => true),
      };
      const { options, capture } = coldHistoryTurn({
        f,
        provider: { ...f.selected.provider, generate, stream: undefined },
        observer,
        question,
        signal,
        prior: [prior],
      });
      let pause = () => {};
      f.authorize.mockImplementation(async () => {
        pause();
        return 'authorized';
      });
      const live = await runContinuableConversationWorkflow(
        options,
        {},
        {
          persisted: await storage.openWorkflowContinuation(owner, capture),
          bindPause: next => {
            pause = next;
          },
          waitForContinue: async () => false,
        },
      );
      expect(live.status).toBe('paused');
      expect(generate).not.toHaveBeenCalled();

      f.authorize.mockImplementation(async () => 'authorized');
      let asked = 0;
      let leave = () => {};
      const onDecisionKeptOpen = jest.fn(async () => returned);
      const resumed = await resumeColdRagConversation({
        database,
        identity: owner,
        dependencies: f.dependencies,
        signal,
        observer: {
          ...observer,
          confirmHistorySave: async () => {
            asked += 1;
            if (asked === 2) leave();
            return true;
          },
          onWorkflowPauseController: request => {
            leave = request;
          },
          onDecisionKeptOpen,
          onRetentionCandidate: jest.fn(async () => 'saved' as never),
        },
      });
      expect(asked).toBe(2);
      expect(onDecisionKeptOpen).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledTimes(returned ? 2 : 1);
      expect(resumed).toMatchObject({
        status: 'completed',
        outcome: { status: returned ? 'answer' : expect.any(String) },
      });
      expect(generate).toHaveBeenCalledTimes(returned ? 3 : 2);
    });
  },
);
