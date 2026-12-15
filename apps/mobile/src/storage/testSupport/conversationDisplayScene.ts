// #3144 test support: one conversation with a completed answer, a saved
// answer in Memory and an interrupted preview, all citing a saved period.
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { setupConversationAnswerMemory } from '../conversationAnswerMemoryStore';
import { createConversationArtifactStorage } from '../conversationArtifactStorage';

export const answer = 'Synthetic saved answer.';
export const fragment = 'Synthetic interrupted fragment.';
export const lease = {
  requestId: 'preview',
  sessionId: 'session',
  sessionVersion: 0,
};
export const identity = {
  requestId: 'answer',
  sessionId: 'session',
  messageId: 'answer',
  sessionVersion: 0,
};

export async function conversationDisplayScene() {
  const f = await healthContextFixture();
  const store = createConversationArtifactStorage(f.database);
  await store.createSession('session', await store.currentGeneration());
  const request = {
    id: identity.requestId,
    sessionId: 'session',
    sessionVersion: 0,
    question: 'Synthetic question',
    createdAt: '2026-11-13T00:00:00.000Z',
  };
  await store.startRequest(request);
  await store.append({
    ...request,
    providerId: 'provider',
    modelId: 'model',
    status: 'complete',
    answer,
    sources: f.saved.sources,
  });
  await f.database.transaction(async tx => {
    await setupConversationAnswerMemory(tx);
    await tx.execute(
      'INSERT INTO saved_conversation_answer_refs (artifact_id, saved_at) VALUES (?, ?)',
      [identity.messageId, '2026-11-13T00:00:01.000Z'],
    );
  });
  await store.startRequest({
    id: lease.requestId,
    sessionId: 'session',
    sessionVersion: 0,
    question: 'Synthetic follow-up',
    createdAt: '2026-11-13T00:00:02.000Z',
  });
  const boundary = await store.invalidatePreview(lease);
  const template = {
    providerId: 'provider',
    modelId: 'model',
    sources: f.saved.sources,
  };
  expect(await store.preparePreview(lease, boundary, template)).toBe(true);
  expect(await store.writePreview(lease, boundary, fragment)).toBe(true);
  await store.interruptRecoveredRequests();
  // A fresh storage handle stands for reopening the conversation.
  const reopened = createConversationArtifactStorage(f.database);
  // The test connection runs one transaction at a time.
  const show = async () => [
    await reopened.readInterruptedPreview(lease),
    await reopened.readCommittedCompletion(identity),
    await reopened.readSavedConversationAnswer(identity.messageId, () => true),
  ];
  return { ...f, store, reopened, show };
}
