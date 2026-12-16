import '../../../../test-support/mocks/localStorage';
import {
  coldHistorySession,
  startColdHistory,
  coldHistoryTurn,
  historyActionReply,
} from '../testSupport/coldHistoryActionFixture';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { runColdConversationWorkflow } from '../../../ragConversation/runColdConversationWorkflow';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';

// Real protected SQLite and LangGraph; all model output and history are synthetic.
test.each([true, false])(
  'restores an undispatched cold action with fresh decision=%s',
  async allowed => {
    await withMigratedDatabase(async db => {
      const session = await coldHistorySession(db.database);
      const { storage, owner, question } = session;
      const { f, signal } = await startColdHistory(db.database, session);
      const save = jest.fn((input, current) =>
        saveConversationHealthHistory(db.database, input, current),
      );
      f.local.data.saveConversationHistory = save;
      const observer = {
        retentionSession: { id: 'session', version: 0 },
        retentionRequestId: 'request',
        confirmHistorySave: jest.fn(async () => true),
      };
      let calls = 0;
      const generate = jest.fn(async () =>
        historyActionReply(++calls, question),
      );
      const provider = { ...f.selected.provider, generate, stream: undefined };
      const { options, capture } = coldHistoryTurn({
        f,
        provider,
        observer,
        question,
        signal,
      });
      let pause = () => {};
      f.authorize.mockImplementationOnce(async () => {
        pause();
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
      expect(generate).not.toHaveBeenCalled();
      expect(save).not.toHaveBeenCalled();
      const saved = await createConversationColdResumeStorage(db.database).open(
        owner,
      );
      expect(saved).toBeDefined();
      const fresh = {
        ...observer,
        confirmHistorySave: jest.fn(async () => allowed),
      };
      await expect(
        restoreColdRagConversationFactory({
          descriptor: saved!,
          dependencies: f.dependencies,
          observer: { ...fresh, retentionRequestId: 'another-request' },
          signal,
          readKnownCallIds: async () => [],
        }),
      ).rejects.toThrow('Cold action ownership changed.');
      expect(generate).not.toHaveBeenCalled();
      expect(fresh.confirmHistorySave).not.toHaveBeenCalled();
      const factory = await restoreColdRagConversationFactory({
        descriptor: saved!,
        dependencies: f.dependencies,
        observer: fresh,
        signal,
        readKnownCallIds: async () => [],
      });
      expect(fresh.confirmHistorySave).not.toHaveBeenCalled();
      const result = await runColdConversationWorkflow({
        database: db.database,
        descriptor: saved!,
        options: factory.options,
        invocation: { signal },
        validateSelection: factory.validateSelection,
        capture: factory.capture,
      });
      expect(result.status).toBe(allowed ? 'result' : 'consent_required');
      expect(fresh.confirmHistorySave).toHaveBeenCalledTimes(1);
      expect(observer.confirmHistorySave).not.toHaveBeenCalled();
      expect(save).toHaveBeenCalledTimes(allowed ? 1 : 0);
      expect(
        (await db.database.execute('SELECT id FROM manual_history_entries'))
          .rows,
      ).toHaveLength(allowed ? 1 : 0);
      await expect(
        runColdConversationWorkflow({
          database: db.database,
          descriptor: saved!,
          options: factory.options,
          invocation: { signal },
          validateSelection: factory.validateSelection,
          capture: factory.capture,
        }),
      ).rejects.toThrow();
      expect(save).toHaveBeenCalledTimes(allowed ? 1 : 0);
    });
  },
);
