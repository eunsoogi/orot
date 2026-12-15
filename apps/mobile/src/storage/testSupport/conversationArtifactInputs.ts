import type { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';

type SavedSources = Awaited<
  ReturnType<typeof healthContextFixture>
>['saved']['sources'];

export function completedConversationTurn(sources: SavedSources) {
  return {
    id: 'turn',
    sessionId: 'session',
    createdAt: '2026-10-05T00:00:00.000Z',
    providerId: 'provider',
    modelId: 'model',
    status: 'complete' as const,
    question: 'question',
    answer: 'answer',
    sources,
  };
}

export function pendingConversationRequest() {
  return {
    id: 'request',
    sessionId: 'session',
    sessionVersion: 0,
    question: 'Synthetic question',
    createdAt: '2026-11-13T00:00:00.000Z',
  };
}
