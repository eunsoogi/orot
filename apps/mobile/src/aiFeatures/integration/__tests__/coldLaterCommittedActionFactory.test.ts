import '../../../../test-support/mocks/localStorage';
import {
  coldHistorySession,
  startColdHistory,
  coldHistoryTurn,
} from '../testSupport/coldHistoryActionFixture';
import { mockProcessIdentity } from '../testSupport/conversationNativeFixtures';
import { prepareBorrowedDatabase } from '../../../../test-support/withMigratedDatabase';
import { expectCommittedHistoryMarker } from '../testSupport/committedHistorySaveSpy';
import {
  retainedActionSources,
  actionRecoveryDecision,
} from '../testSupport/retainedActionSources';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { committedActionCrashSnapshot } from '../testSupport/committedActionCrashSnapshot';
import { openConversationRecovery } from '../../../storage/openConversationRecovery';
import { runCommittedActionConversationWorkflow } from '../../../ragConversation/runCommittedActionConversationWorkflow';
import {
  recoverConversationHealthHistory,
  recoverConversationHealthHistoryResult,
} from '../../../storage/recoverConversationHealthHistory';
import { providerSuccess } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';
// Real protected SQLite and LangGraph; all model output and history are synthetic.

const nativeProcess = mockProcessIdentity();

test.each([
  [2, true],
  [2, false],
  [2, 'later-denied'],
  [3, true],
  [3, false],
  [3, 'later-denied'],
] as const)(
  'recovers a later committed action before its graph result checkpoint without another write, count=%s decision=%s',
  async (count, mode) => {
    const allowed = mode === true;

    nativeProcess.set('11111111-1111-4111-8111-111111111111');
    const db = openSqliteTestDatabase(':memory:');
    try {
      await prepareBorrowedDatabase(db.database);
      const session = await coldHistorySession(db.database);
      const { storage, owner, question } = session;
      const [prior, earlier] = await retainedActionSources(db.database);
      const { f, signal } = await startColdHistory(
        db.database,
        session,
        data => {
          data.conversationArtifactDiscovery = async registry =>
            createConversationArtifactDiscovery({
              database: db.database,
              storage,
              registry,
              data,
            });
        },
      );
      let restoreCrashCut: (() => Promise<void>) | undefined;
      const save = jest.fn(async (input, current) => {
        restoreCrashCut = await committedActionCrashSnapshot(db.database);
        return saveConversationHealthHistory(db.database, input, current);
      });
      f.local.data.saveConversationHistory = save;
      f.local.data.recoverConversationHistory = (input, current) =>
        recoverConversationHealthHistory(db.database, input, current);
      f.local.data.recoverConversationHistoryResult = (input, current) =>
        recoverConversationHealthHistoryResult(db.database, input, current);
      const observer = {
        retentionSession: { id: 'session', version: 0 },
        retentionRequestId: 'request',
        retainedHistory: [prior, earlier],
        confirmHistorySave: jest.fn(async () => true),
      };
      let calls = 0;
      const generate = jest.fn(async () => {
        calls++;
        return calls <= count
          ? providerSuccess({
              text: '',
              finishReason: 'tool_calls' as const,
              toolCalls: [
                {
                  id: `action-call-${calls}`,
                  name: 'save-past-health-history',
                  arguments: {
                    userMessage: [question, prior.question, earlier.question][
                      calls - 1
                    ],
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
        prior: [prior, earlier],
      });
      const persisted = await storage.openWorkflowContinuation(owner, capture);
      const live = await runContinuableConversationWorkflow(
        options,
        {},
        {
          persisted,
          bindPause: () => {},
          waitForContinue: async () => false,
        },
      );
      expect(live.status).toBe('result');
      expect(save).toHaveBeenCalledTimes(count);
      await expectCommittedHistoryMarker(db.database, `tool-${count}`);
      expect(restoreCrashCut).toBeDefined();
      await restoreCrashCut!();
      // The restored graph/journal is exactly the durable pre-write snapshot; the
      // separate domain transaction/receipt survived this simulated crash cut.
      expect(
        await openConversationRecovery(db.database, owner, signal),
      ).toBeUndefined();
      nativeProcess.set('22222222-2222-4222-8222-222222222222');
      const reopened = await openConversationRecovery(
        db.database,
        owner,
        signal,
      );
      expect(reopened?.actionRecovery).toBeDefined();
      const fresh = {
        ...observer,
        confirmHistorySave: actionRecoveryDecision(mode, count),
      };
      const factory = await restoreColdRagConversationFactory({
        descriptor: reopened!.descriptor,
        dependencies: f.dependencies,
        observer: fresh,
        signal,
        readKnownCallIds: async () => [],
      });
      generate.mockClear();
      calls = count;
      const resume = () =>
        runCommittedActionConversationWorkflow({
          database: db.database,
          descriptor: reopened!.descriptor,
          actionRecovery: reopened!.actionRecovery!,
          options: factory.options,
          invocation: { signal },
          validateSelection: factory.validateSelection,
          capture: async batches => ({
            ...(await factory.capture(batches)),
            completion,
          }),
        });
      if (allowed) expect((await resume()).status).toBe('result');
      else await expect(resume()).rejects.toThrow('could not be verified');
      expect(fresh.confirmHistorySave).toHaveBeenCalledTimes(
        mode === false ? 1 : count,
      );
      expect(save).toHaveBeenCalledTimes(count);
      expect(generate).toHaveBeenCalledTimes(allowed ? 1 : 0);
      expect(
        (await db.database.execute('SELECT id FROM manual_history_entries'))
          .rows,
      ).toHaveLength(count);
      await expect(resume()).rejects.toThrow();
      expect(
        await openConversationRecovery(db.database, owner, signal),
      ).toBeUndefined();
      expect(save).toHaveBeenCalledTimes(count);
    } finally {
      nativeProcess.restore();
      db.close();
    }
  },
);
