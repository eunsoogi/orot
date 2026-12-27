import type { PublicWebSearch } from '@orot/model-runtime';
import type { SqlDatabase } from '@orot/storage';
import { selectedTextProvider } from '../../../providers/testSupport/selectedTextProvider';
import { runRagConversationTurn } from '../../../ragConversation/service';
import { SqlCipherAgentMemoryStorage } from '../../../storage/agentMemoryStorage';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { openLocalAgentMemoryDatabase } from '../../../storage/secureDatabase';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createRagConversationService } from '../ragConversationService';
import type { ReportModel } from './reportRoutes';
import { stopControl } from './silentReply';
import { localData, memoryRecord } from './featureServiceFixtures';

/** Runs the production Disease Possibility route with one selected model over
 * synthetic notes, and keeps its turn as the conversation does. */
export async function runExternalPossibility(
  database: SqlDatabase,
  { provider: model, modelId, remote }: ReportModel,
  notes: number,
  /** Allows public search. Without it only the selected model gets a request. */
  search?: PublicWebSearch,
) {
  // A copy would lose the methods of a provider class.
  const provider = search
    ? Object.assign(model, { searchPublicWeb: search })
    : model;
  const artifacts = createConversationArtifactStorage(database);
  const turn = { id: 'external-possibility', sessionId: 'external-session' };
  const createdAt = '2026-11-17T00:00:00.000Z';
  const question = '가능성과 부족한 정보를 정리해 주세요.';
  await artifacts.createSession(
    turn.sessionId,
    await artifacts.currentGeneration(),
  );
  await artifacts.startRequest({
    ...turn,
    sessionVersion: 0,
    question,
    createdAt,
  });
  const records = Array.from({ length: notes }, (_, index) =>
    memoryRecord(index + 1),
  );
  // The save checks each cited note against the stored one again.
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  const memories = new SqlCipherAgentMemoryStorage(database);
  for (const record of records) await memories.append(record);
  const { data } = localData(records);
  data.openConversationArtifactStorage = async () => artifacts;
  const send = createRagConversationService({
    selectedAi: async () => selectedTextProvider(provider, remote, modelId),
    consent: {
      authorize: async request =>
        !search && request.consentScope?.purpose === 'public_web_search'
          ? 'renewal_required'
          : 'authorized',
    },
    queryConsent: { authorize: async () => 'authorized' },
    externalEvidence: { search: async () => ({ status: 'empty' as const }) },
    loadLocalData: async () => data,
    registry: new LocalEvidenceReferenceRegistry(),
    ragRunner: runRagConversationTurn,
  });
  const result = await send(
    question,
    [],
    stopControl().signal,
    {
      inputOrigin: 'shortcut',
      retentionRequestId: turn.id,
      retentionSession: { id: turn.sessionId, version: 0 },
      openWorkflowContinuation: (owner, reconstruct) =>
        artifacts.openWorkflowContinuation(owner, reconstruct),
      onWorkflowPauseController: () => {},
      onWorkflowPaused: async () => false,
      onRetentionCandidate: async (candidate, signal) =>
        artifacts.append(
          {
            ...candidate,
            ...turn,
            createdAt,
            status: candidate.status ?? 'complete',
          },
          signal,
        ),
    },
    { intent: 'possibilities', entryKey: 'synthetic' },
  );
  if (result.status !== 'answer') {
    const kept = await artifacts.read(turn.id);
    expect(kept?.status).not.toBe('complete');
    expect(kept?.citations ?? []).toEqual([]);
    throw new Error(JSON.stringify(result));
  }
  return turn.id;
}
