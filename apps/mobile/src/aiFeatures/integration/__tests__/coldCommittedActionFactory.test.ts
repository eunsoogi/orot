import '../../../../test-support/mocks/localStorage';
import {
  coldHistorySession,
  startColdHistory,
  coldHistoryTurn,
  historyActionReply,
} from '../testSupport/coldHistoryActionFixture';
import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createMultiAgentPauseController } from '@orot/agent-runtime';
import { recoverConversationHealthHistory } from '../../../storage/recoverConversationHealthHistory';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { runColdConversationWorkflow } from '../../../ragConversation/runColdConversationWorkflow';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';

// Real protected SQLite and LangGraph; all model output and history are synthetic.
test.each([true, false, 'repause'] as const)(
  'restores an already committed action without replay, decision=%s',
  async mode => {
    const allowed = mode !== false;

    await withMigratedDatabase(async db => {
      const session = await coldHistorySession(db.database);
      const { storage, owner, question } = session;
      const { f, signal } = await startColdHistory(db.database, session);
      const save = jest.fn((input, current) =>
        saveConversationHealthHistory(db.database, input, current),
      );
      f.local.data.saveConversationHistory = save;
      f.local.data.recoverConversationHistory = (input, current) =>
        recoverConversationHealthHistory(db.database, input, current);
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
      const { options, capture, completion } = coldHistoryTurn({
        f,
        provider,
        observer,
        question,
        signal,
      });
      let pause = () => {};
      let approvals = 0;
      f.authorize.mockImplementation(async () => {
        if (++approvals === 2) pause();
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
      expect(generate).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledTimes(1);
      let saved = await createConversationColdResumeStorage(db.database).open(
        owner,
      );
      expect(saved).toBeDefined();
      const fresh = {
        ...observer,
        confirmHistorySave: jest.fn(async () => allowed),
      };
      let factory = await restoreColdRagConversationFactory({
        descriptor: saved!,
        dependencies: f.dependencies,
        observer: fresh,
        signal,
        readKnownCallIds: async () => [],
      });
      expect(fresh.confirmHistorySave).not.toHaveBeenCalled();
      const control = createMultiAgentPauseController();
      if (mode === 'repause')
        f.authorize.mockImplementationOnce(async () => {
          control.requestPause();
          return 'authorized';
        });
      const resume = () =>
        runColdConversationWorkflow({
          database: db.database,
          descriptor: saved!,
          options: factory.options,
          invocation: { signal, pause: control },
          validateSelection: factory.validateSelection,
          capture: async batches => ({
            ...(await factory.capture(batches)),
            completion,
          }),
        });
      let result = await resume();
      if (mode === 'repause') {
        expect(result.status).toBe('paused');
        expect(save).toHaveBeenCalledTimes(1);
        saved = await createConversationColdResumeStorage(db.database).open(
          owner,
        );
        expect(saved?.attempt).toBe(1);
        factory = await restoreColdRagConversationFactory({
          descriptor: saved!,
          dependencies: f.dependencies,
          observer: fresh,
          signal,
          readKnownCallIds: async () => [],
        });
        result = await runColdConversationWorkflow({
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
      }
      expect(result.status).toBe(allowed ? 'result' : 'stale_evidence');
      expect(fresh.confirmHistorySave).toHaveBeenCalledTimes(
        mode === 'repause' ? 2 : 1,
      );
      expect(observer.confirmHistorySave).toHaveBeenCalledTimes(1);
      expect(save).toHaveBeenCalledTimes(1);
      expect(
        (await db.database.execute('SELECT id FROM manual_history_entries'))
          .rows,
      ).toHaveLength(1);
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
      expect(save).toHaveBeenCalledTimes(1);
    });
  },
);
