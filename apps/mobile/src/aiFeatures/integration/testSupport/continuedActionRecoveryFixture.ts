import {
  coldHistorySession,
  startColdHistory,
  coldHistoryTurn,
} from './coldHistoryActionFixture';
import { openMigratedConnection } from '../../../../test-support/withMigratedDatabase';
import { providerSuccess } from '@orot/model-runtime';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { saveConversationHealthHistory } from '../../../storage/conversationHealthHistory';
import {
  recoverConversationHealthHistory,
  recoverConversationHealthHistoryResult,
} from '../../../storage/recoverConversationHealthHistory';
import { openConversationRecovery } from '../../../storage/openConversationRecovery';
import { runCommittedActionConversationWorkflow } from '../../../ragConversation/runCommittedActionConversationWorkflow';
import { runContinuableConversationWorkflow } from '../../../ragConversation/conversationWorkflowContinuation';
import { committedActionCrashSnapshot } from './committedActionCrashSnapshot';
import { retainedActionSources } from './retainedActionSources';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { restoreColdRagConversationFactory } from '../restoreColdRagConversationFactory';

/** Actual SQLite and SDK workflow with synthetic providers and a controllable crash cut. */
export async function continuedActionRecoveryFixture() {
  const db = await openMigratedConnection(openSqliteTestDatabase(':memory:'));

  const session = await coldHistorySession(db.database);
  const { storage, owner, question } = session;
  const prior = await retainedActionSources(db.database);
  const { f, signal, search } = await startColdHistory(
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
  let crash: (() => Promise<void>) | undefined;
  const save = jest.fn(async (input, current) => {
    crash = await committedActionCrashSnapshot(db.database);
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
    retainedHistory: [...prior],
    confirmHistorySave: jest.fn(async () => true),
  };
  let plan: string[] = [];
  let ordinal = 0;
  const generate = jest.fn(async () => {
    const next = plan.shift();
    return next
      ? providerSuccess({
          text: '',
          finishReason: 'tool_calls' as const,
          toolCalls: [
            {
              id: `new-action-${++ordinal}`,
              name: 'save-past-health-history',
              arguments: { userMessage: next },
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
  const { capture, completion, options } = coldHistoryTurn({
    f,
    provider,
    observer,
    question,
    signal,
    prior,
    search,
  });
  const open = () => openConversationRecovery(db.database, owner, signal);
  return {
    db,
    question,
    prior,
    save,
    generate,
    observer,
    open,
    plan(messages: string[]) {
      plan = messages;
    },
    async crash() {
      if (!crash) throw new Error('Missing synthetic cut');
      await crash();
    },
    async live() {
      const persisted = await storage.openWorkflowContinuation(owner, capture);
      return runContinuableConversationWorkflow(
        options,
        {},
        { persisted, bindPause: () => {}, waitForContinue: async () => false },
      );
    },
    async recover(
      confirmHistorySave = jest.fn(async () => true),
      recoverySignal = signal,
    ) {
      const reopened = await open();
      if (!reopened?.actionRecovery) throw new Error('No committed recovery');
      const factory = await restoreColdRagConversationFactory({
        descriptor: reopened.descriptor,
        dependencies: f.dependencies,
        observer: { ...observer, confirmHistorySave },
        signal: recoverySignal,
        readKnownCallIds: async () => [],
      });
      return runCommittedActionConversationWorkflow({
        database: db.database,
        descriptor: reopened.descriptor,
        actionRecovery: reopened.actionRecovery,
        options: factory.options,
        invocation: { signal: recoverySignal },
        validateSelection: factory.validateSelection,
        capture: async batches => ({
          ...(await factory.capture(batches)),
          completion,
        }),
      });
    },
  };
}
