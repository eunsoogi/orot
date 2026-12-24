import '../../../test-support/mocks/conversationExecution';
import { coldPausedConversationFixture } from '../../aiFeatures/integration/testSupport/coldPausedConversationFixture';
import { resumeColdRagConversation } from '../../aiFeatures/integration/resumeColdRagConversation';
import { createConversationTurnRetention } from '../../ragConversation/conversationTurnRetention';
import { createConversationColdResumeStorage } from '../conversationColdResumeStorage';
import { createConversationOperationJournal } from '../conversationOperationJournal';
import { installFirstWriteSchema } from '../firstWriteSchema';
import { eraseRetiredMemoryRecovery } from '../retiredMemoryRecovery';
import { launch, secret } from '../testSupport/deletedMemoryText';
import { starts } from '../testSupport/freshStarts';
import { owner, rowsOf, saveWork } from '../testSupport/recoveryOfMemory';

const identity = {
  requestId: 'request',
  sessionId: 'session',
  sessionVersion: 0,
};

test.each(['completed', 'interrupted'] as const)(
  'nothing reads the stored work of a %s request',
  status =>
    starts(async database => {
      await launch(database);
      await saveWork(database, 'request', status, secret, [
        owner('request', 1),
      ]);
      const journal = await createConversationOperationJournal(
        database,
        { ...identity, operationRunId: 'run-request' },
        async () => true,
      );
      const operation = {
        operationId: 'call-1',
        input: `${secret} request`,
        evidenceReferences: [],
      };
      expect(await journal.loadOrCreate(operation)).toEqual({
        status: 'invalidated',
      });
      expect(await journal.loadPrepared!('call-2')).toBeUndefined();
      const request = { modelId: 'synthetic', messages: [] };
      expect(
        await journal.steering!.bind('call-1', request as never),
      ).toBeUndefined();
      expect(
        await createConversationColdResumeStorage(database).open(identity),
      ).toBeUndefined();
    }),
);

test('a real paused conversation still continues after the deletion', async () => {
  const f = await coldPausedConversationFixture();
  const { database } = f.connection;
  try {
    await database.transaction(installFirstWriteSchema);
    const before = await rowsOf(database, 'request');
    expect(before.conversation_cold_resumes).toHaveLength(1);
    await database.transaction(tx => eraseRetiredMemoryRecovery(tx, 'memory'));
    expect(await rowsOf(database, 'request')).toEqual(before);
    const result = await resumeColdRagConversation({
      database,
      identity,
      dependencies: f.dependencies,
      observer: {
        retentionRequestId: 'request',
        retentionSession: { id: 'session', version: 0 },
        onWorkflowPauseController: () => {},
        onRetentionCandidate: createConversationTurnRetention({
          storage: f.storage,
          sessionId: 'session',
          turnId: 'request',
          sessionVersion: 0,
          createdAt: '2026-11-14T00:00:00.000Z',
          restored: true,
        }).save,
      },
      signal: f.controller.signal,
    });
    expect(result.status).toBe('completed');
  } finally {
    f.connection.close();
  }
});
