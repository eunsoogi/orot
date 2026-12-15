import type { createConversationArtifactStorage } from '../conversationArtifactStorage';

export async function seedInterruptedStartupConversation(
  archive: ReturnType<typeof createConversationArtifactStorage>,
  expected: { id: string; version: number },
) {
  const request = {
    sessionId: expected.id,
    sessionVersion: expected.version,
    createdAt: '2035-01-15T00:00:00.000Z',
  };
  await archive.startRequest({
    ...request,
    id: 'active-request',
    question: 'Synthetic held input',
  });
  await archive.appendToolEvent({
    ...request,
    messageId: 'active-request',
    event: {
      version: 1,
      operationRunId: 'run',
      callId: 'tool',
      toolName: 'local_search',
      order: 1,
      status: 'started',
      inputSummary: { sourceKind: 'personal_record' },
      sources: [],
    },
  });
}
