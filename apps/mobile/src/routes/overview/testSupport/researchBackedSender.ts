import { captureConversationSources } from '../../../aiFeatures/integration/captureConversationSources';
import { createConversationArtifactDiscovery } from '../../../aiFeatures/integration/conversationArtifactDiscovery';
import { conversationGeneratedTools } from '../../../aiFeatures/integration/conversationGeneratedTools';
import { loadConversationHistory } from '../../../aiFeatures/integration/conversationHistorySources';
import { localData } from '../../../aiFeatures/integration/featureServiceFixtures';
import { createResearchArtifactDiscovery } from '../../../aiFeatures/integration/researchArtifactDiscovery';
import type { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { syntheticTurn } from '../../../storage/testSupport/toolAppendAttributionFixture';
import { openFixture, stockSender } from './overviewPossibilityFixture';

type Fixture = Awaited<ReturnType<typeof healthContextFixture>>;
type Data = Awaited<ReturnType<typeof openFixture>>;
type Send = ReturnType<typeof stockSender>['send'];
const now = '2026-10-05T00:00:00.000Z';
export const earlierAnswerId = 'earlier-literature-answer';

/** A sender whose Possibility uses an earlier answer that cited a saved
 * literature result (`research-1`), found with the product conversation
 * research tool and restored with the product history loader. With
 * `researchSourceId`, the result itself depends on that health record. */
export function researchBackedSend(
  fixture: Fixture,
  data: Data,
  researchSourceId?: string,
) {
  return async (...args: Parameters<Send>): ReturnType<Send> => {
    const storage = createResearchArtifactStorage(data.database);
    await storage.append(
      [
        {
          createdAt: now,
          originFeature: 'medical_literature',
          providerId: null,
          modelId: null,
          source: {
            kind: 'publication',
            status: 'historical_snapshot',
            retrievedAt: now,
            title: 'Synthetic independent study',
            url: 'https://europepmc.org/article/MED/123',
          },
          generatedText: null,
        },
      ],
      await storage.currentGeneration(),
    );
    if (researchSourceId)
      await data.database.execute(
        "INSERT INTO research_artifact_sources VALUES (1, 'health_observation', ?)",
        [researchSourceId],
      );
    const inputs = {
      ...localData([]).data,
      researchArtifactDiscovery: async () =>
        createResearchArtifactDiscovery(storage),
    };
    const { tools } = conversationGeneratedTools(
      inputs,
      fixture.registry,
      undefined,
    );
    const tool = tools.find(item => item.id === 'local-research-artifacts');
    if (!tool) throw new Error('Missing conversation research tool');
    const found = await tool.search({
      operationRunId: 'report',
      operationKey: 'priorStudy',
      input: { query: 'synthetic independent study' },
      allowedScope: { sourceKinds: ['generated_artifact'] },
      resultLimit: 3,
      maxPayloadBytes: 10000,
      signal: new AbortController().signal,
    });
    if ('status' in found || found.items.length !== 1)
      throw new Error('Expected one saved research result');
    const captured = await captureConversationSources(
      [found.items[0]!],
      fixture.registry,
      new AbortController().signal,
    );
    const { rows } = await data.database.execute(
      'SELECT id FROM conversation_artifact_sessions WHERE id <> ?',
      [syntheticTurn.sessionId],
    );
    const sessionId = String(rows[0]?.id);
    const question = 'Earlier literature question';
    await data.storage.append({
      id: earlierAnswerId,
      sessionId,
      createdAt: now,
      providerId: 'sample',
      modelId: 'sample',
      status: 'complete',
      question,
      answer: 'Earlier answer with publication',
      citations: captured.sources.map(source => source.reference),
      sources: captured.sources,
    });
    const history = await loadConversationHistory({
      session: { id: sessionId, version: 0 },
      retainedHistory: [{ id: earlierAnswerId, question }],
      messages: [],
      data: {
        ...inputs,
        conversationArtifactDiscovery: async registry =>
          createConversationArtifactDiscovery({
            database: data.database,
            storage: data.storage,
            registry: registry ?? fixture.registry,
            data: inputs,
          }),
      },
      registry: fixture.registry,
      signal: new AbortController().signal,
    });
    if (!history.sources.length) throw new Error('No restored sources');
    return stockSender(fixture, false, history.sources).send(...args);
  };
}
