import { withMigratedDatabase } from '../../../../test-support/withMigratedDatabase';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { createConversationArtifactDiscovery } from '../conversationArtifactDiscovery';
import { createConversationArtifactTool } from '../conversationArtifactTool';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { appendEarlierSummary } from '../testSupport/appendEarlierSummary';
import { referenceOnly } from '../../../diseaseHypotheses/resultValidation';
import { localData } from '../testSupport/featureServiceFixtures';

test('an earlier saved possibility keeps its generated conversation parent and goes with it', async () => {
  await withMigratedDatabase(async connection => {
    const conversations = createConversationArtifactStorage(
      connection.database,
    );
    await conversations.createSession(
      'session',
      await conversations.currentGeneration(),
    );
    await conversations.append({
      id: 'private-turn',
      sessionId: 'session',
      createdAt: '2026-10-05T00:00:00.000Z',
      providerId: 'provider',
      modelId: 'model',
      status: 'complete',
      question: 'Synthetic question',
      answer: 'Synthetic history',
      sources: [],
      citations: [],
    });
    const storage = createSymptomSummaryStorage(connection.database);
    const data = Object.assign(localData([]).data, {
      conversationArtifactDiscovery: async (
        registry: LocalEvidenceReferenceRegistry,
      ) =>
        createConversationArtifactDiscovery({
          database: connection.database,
          storage: conversations,
          data,
          registry,
        }),
    });
    const registry = new LocalEvidenceReferenceRegistry();
    const batch = await createConversationArtifactTool(data, registry).search({
      operationRunId: 'run',
      operationKey: 'search',
      input: { query: 'Synthetic' },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: 1,
      maxPayloadBytes: 20000,
      signal: new AbortController().signal,
    });
    if ('status' in batch || !batch.items[0]) throw new Error('Missing parent');
    const { id: savedId } = await appendEarlierSummary({
      storage,
      registry,
      id: 'earlier',
      createdAt: '2026-10-06T00:00:00.000Z',
      analysis: {
        hypotheses: [
          {
            title: 'Earlier result',
            summary: 'A previous AI answer.',
            uncertainty: 'Unknown',
            missingData: [],
            supportingEvidence: [referenceOnly(batch.items[0])],
            contraryEvidence: [],
          },
        ],
      },
    });
    const saved = await storage.read(savedId);
    expect(saved?.sources).toEqual([
      expect.objectContaining({
        kind: 'generated_conversation',
        id: 'private-turn',
      }),
    ]);
    await conversations.deleteSession('session');
    expect(await storage.read(savedId)).toEqual(saved);
  });
});
