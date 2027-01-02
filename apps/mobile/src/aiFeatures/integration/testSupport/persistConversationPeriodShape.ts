import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { openSqliteTestDatabase } from '../../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createConversationColdResumeStorage } from '../../../storage/conversationColdResumeStorage';
import type { ConversationColdResumeDescriptor } from '../../../storage/conversationColdResumeDescriptor';
import { continuationManifest } from '../../../storage/conversationWorkflowContinuationIdentity';
import { createConversationWorkflowContinuationStore } from '../../../storage/conversationWorkflowContinuationStore';
import { createConversationWorkflowResumeStorage } from '../../../storage/conversationWorkflowResumeStorage';

export async function persistConversationPeriodShape(
  descriptor: ConversationColdResumeDescriptor,
  options: Parameters<typeof continuationManifest>[2],
) {
  return withMigratedDatabase(
    async ({ database, filename }) => {
      const requests = createConversationArtifactStorage(database);
      const { requestId, sessionId, sessionVersion } = descriptor.manifest;
      const identity = { requestId, sessionId, sessionVersion };
      await requests.createSession(
        sessionId,
        await requests.currentGeneration(),
      );
      await requests.startRequest({
        id: requestId,
        sessionId,
        sessionVersion,
        question: descriptor.request,
        createdAt: '2026-11-14T00:00:00.000Z',
      });
      const persisted = await createConversationWorkflowContinuationStore(
        database,
        identity,
      );
      await persisted.initialize(options, new AbortController().signal);
      const checkpointId = descriptor.checkpointId;
      await persisted.checkpointer.put(
        { configurable: { thread_id: persisted.threadId } },
        {
          v: 4,
          ts: '2026-11-14T00:00:00.000Z',
          channel_versions: {},
          versions_seen: {},
          id: checkpointId,
          channel_values: {},
        },
        { source: 'loop', step: 0, parents: {} },
        {},
      );
      const manifest = continuationManifest(
        identity,
        persisted.threadId,
        options,
      );
      const store = createConversationColdResumeStorage(database);
      const saved = {
        ...descriptor,
        manifest,
        sourceEpoch: await store.sourceEpoch(),
      };
      await createConversationWorkflowResumeStorage(
        database,
        async () => {},
        async () => true,
      ).saveBoundary(
        manifest,
        {
          checkpointId,
          phase: 'task_response',
          pendingOperation: false,
          terminal: false,
        },
        0,
      );
      await store.save(saved);
      await requests.interruptRequest(
        requestId,
        sessionId,
        sessionVersion,
        'interrupted',
        'expired',
      );
      const second = openSqliteTestDatabase(filename);
      try {
        const reopened = await createConversationColdResumeStorage(
          second.database,
        ).open(identity);
        expect(reopened).toEqual(saved);
        if (!reopened) throw new Error('Missing durable period descriptor.');
        return reopened;
      } finally {
        second.close();
      }
    },
    { file: true },
  );
}
