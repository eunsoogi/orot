import '../../../../test-support/mocks/localStorage';
import {
  coldHistorySession,
  startColdHistory,
  coldHistoryTurn,
} from '../testSupport/coldHistoryActionFixture';
import { mockProcessIdentity } from '../testSupport/conversationNativeFixtures';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { recoverConversationHealthHistory } from '../../../storage/recoverConversationHealthHistory';
import { providerSuccess } from '@orot/model-runtime';
import {
  committedHistorySaveSpy,
  expectCommittedHistoryMarker,
} from '../testSupport/committedHistorySaveSpy';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { runColdConversationWorkflow } from '../../../ragConversation/runColdConversationWorkflow';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';

const nativeProcess = mockProcessIdentity();

// Real protected SQLite and LangGraph; all model output and history are synthetic.
test.each([true, false] as const)(
  'restores two distinct committed history actions without replay, decision=%s',
  async mode => {
    nativeProcess.set('12345678-1234-4234-8234-123456789abc');
    const allowed = mode !== false;

    await withMigratedDatabase(async db => {
      const session = await coldHistorySession(db.database);
      const { storage, owner, question } = session;
      const prior = {
        id: 'prior',
        question: '지난달 기침을 한 것 같아요.',
        answer: '확인했습니다.',
      };
      await db.database.execute(
        'INSERT INTO conversation_artifacts (id, session_id, created_at, result_json) VALUES (?, ?, ?, ?)',
        [
          prior.id,
          'session',
          '2026-11-14T00:00:00.000Z',
          JSON.stringify(prior),
        ],
      );
      const { f, signal } = await startColdHistory(db.database, session);
      const save = committedHistorySaveSpy(db.database);
      f.local.data.saveConversationHistory = save;
      f.local.data.recoverConversationHistory = (input, current) =>
        recoverConversationHealthHistory(db.database, input, current);
      const observer = {
        retentionSession: { id: 'session', version: 0 },
        retentionRequestId: 'request',
        retainedHistory: [prior],
        confirmHistorySave: jest.fn(async () => true),
      };
      let calls = 0;
      const generate = jest.fn(async () => {
        calls++;
        return calls <= 2
          ? providerSuccess({
              text: '',
              finishReason: 'tool_calls' as const,
              toolCalls: [
                {
                  id: `action-call-${calls}`,
                  name: 'save-past-health-history',
                  arguments: {
                    userMessage: calls === 1 ? question : prior.question,
                  },
                },
              ],
            })
          : providerSuccess({
              text: JSON.stringify({
                type: 'result',
                value: { answerKind: 'conversation', answer: '확인했습니다.' },
                citations: [],
              }),
              finishReason: 'complete' as const,
              toolCalls: [],
            });
      });
      const provider = { ...f.selected.provider, generate, stream: undefined };
      const { options, capture, completion } = coldHistoryTurn({
        f,
        provider,
        observer,
        question,
        signal,
        prior: [prior],
      });
      let pause = () => {};
      let approvals = 0;
      f.authorize.mockImplementation(async () => {
        if (++approvals === 3) pause();
        return 'authorized';
      });
      const persisted = await storage.openWorkflowContinuation(owner, capture);
      const paused = await runContinuableConversationWorkflow(
        options,
        {},
        {
          persisted,
          bindPause: next => {
            pause = next;
          },
          waitForContinue: async () => false,
        },
      );
      expect(paused.status).toBe('paused');
      await expectCommittedHistoryMarker(db.database, 'tool-2');
      expect(generate).toHaveBeenCalledTimes(2);
      expect(save).toHaveBeenCalledTimes(2);
      const saved = await createConversationColdResumeStorage(db.database).open(
        owner,
      );
      expect(saved).toBeDefined();
      const fresh = {
        ...observer,
        confirmHistorySave: jest.fn(async () => allowed),
      };
      const factory = await restoreColdRagConversationFactory({
        descriptor: saved!,
        dependencies: f.dependencies,
        observer: fresh,
        signal,
        readKnownCallIds: async () => [],
      });
      expect(fresh.confirmHistorySave).not.toHaveBeenCalled();
      const resume = () =>
        runColdConversationWorkflow({
          database: db.database,
          descriptor: saved!,
          options: factory.options,
          invocation: { signal },
          validateSelection: factory.validateSelection,
          capture: async batches => ({
            ...(await factory.capture(batches)),
            completion,
          }),
        });
      const result = await resume();
      expect(result.status).toBe(allowed ? 'result' : 'stale_evidence');
      expect(fresh.confirmHistorySave).toHaveBeenCalledTimes(allowed ? 2 : 1);
      expect(observer.confirmHistorySave).toHaveBeenCalledTimes(2);
      expect(save).toHaveBeenCalledTimes(2);
      expect(
        (await db.database.execute('SELECT id FROM manual_history_entries'))
          .rows,
      ).toHaveLength(2);
      await expect(
        runColdConversationWorkflow({
          database: db.database,
          descriptor: saved!,
          options: factory.options,
          invocation: { signal },
          validateSelection: factory.validateSelection,
          capture: async batches => ({
            ...(await factory.capture(batches)),
            completion,
          }),
        }),
      ).rejects.toThrow();
      expect(save).toHaveBeenCalledTimes(2);
    });
  },
);
