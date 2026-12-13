import { bindHealthContextTool } from '../../aiFeatures/integration/bindHealthContextTool';
import { LocalEvidenceReferenceRegistry } from '../../aiFeatures/integration/evidenceRegistry';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { saveConversationHealthHistory } from '../../storage/conversationHealthHistory';
import type { LiveCommonConversationPort } from '../liveCommonConversationRun';
import { fixture } from './liveResponsesProtectedFixture';

type Turn = Parameters<
  Parameters<LiveCommonConversationPort['subscribe']>[1]
>[0];

/** A real in-memory Conversation request and a synthetic measurement share
 * one database. Neither the socket nor the model can supply a storage owner. */
export async function liveHistoryTurnFixture() {
  const db = await fixture();
  const source = '몇 년 전 수술을 받았던 것 같아요.';
  const registry = new LocalEvidenceReferenceRegistry();
  const storage = createConversationArtifactStorage(db.database);
  const sessionId = 'synthetic-conversation';
  const requestId = 'synthetic-request';
  await storage.createSession(sessionId, await storage.currentGeneration());
  await storage.startRequest({
    id: requestId,
    sessionId,
    sessionVersion: 0,
    question: source,
    createdAt: '2026-11-25T00:00:00.000Z',
  });
  const save = jest.fn(saveConversationHealthHistory.bind(null, db.database));
  const data = {
    ...(await db.openData()),
    manualHistory: db.records.manualHistory,
    saveConversationHistory: save,
  };
  const health = bindHealthContextTool(data, registry, 'rag')!;
  return {
    data,
    source,
    registry,
    close: db.close,
    read: db.read,
    saveConversationHistory: save,
    observer: {
      retentionSession: { id: sessionId, version: 0 },
      retentionRequestId: requestId,
    },
    // Same response and call, distinct native challenges and tool receipts.
    readBeforeSave(turn: Turn): Turn {
      const owner = { ...turn.owner, delegationId: 'read' };
      const call = {
        ...owner,
        toolCallId: 'measurement',
        challengeId: 'read-challenge',
        name: health.id,
        args: JSON.stringify({ topics: ['measurements'], days: 7 }),
      };
      return {
        owner,
        utterance: { kind: 'context-free', current: () => true },
        nativeChallengeCurrent: candidate =>
          candidate.toolCallId === call.toolCallId,
        select: async () => ({ owner, calls: [call] }),
        workflow: { ...turn.workflow, tools: [health] },
      };
    },
  };
}
