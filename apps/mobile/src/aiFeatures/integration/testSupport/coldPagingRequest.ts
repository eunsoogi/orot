import type { SqlDatabase } from '@orot/storage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import type { coldRagFactoryFixture } from './coldRagFactoryFixture';

type PagingFixture = Awaited<ReturnType<typeof coldRagFactoryFixture>>;

export async function startColdPagingRequest(
  database: SqlDatabase,
  f: PagingFixture,
  generate: PagingFixture['selected']['provider']['generate'],
) {
  const provider = {
    ...f.selected.provider,
    capabilities: {
      ...f.selected.provider.capabilities,
      toolCalling: true,
    },
    generate,
    stream: undefined,
  };
  f.options.provider = provider;
  f.dependencies.selectedAi.mockResolvedValue({ ...f.selected, provider });
  const storage = createConversationArtifactStorage(database);
  const identity = {
    requestId: 'request',
    sessionId: 'session',
    sessionVersion: 0,
  };
  await storage.createSession('session', await storage.currentGeneration());
  await storage.startRequest({
    ...identity,
    id: 'request',
    question: f.options.request,
    createdAt: '2026-11-14T00:00:00.000Z',
  });
  return { storage, identity };
}
