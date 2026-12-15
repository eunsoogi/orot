import { captureConversationSources } from '../../../aiFeatures/integration/captureConversationSources';
import { createConversationArtifactDiscovery } from '../../../aiFeatures/integration/conversationArtifactDiscovery';
import { conversationGeneratedTools } from '../../../aiFeatures/integration/conversationGeneratedTools';
import { loadConversationHistory } from '../../../aiFeatures/integration/conversationHistorySources';
import { localData } from '../../../aiFeatures/integration/testSupport/featureServiceFixtures';
import { createResearchArtifactDiscovery } from '../../../aiFeatures/integration/researchArtifactDiscovery';
import { localQueryTimestampKey } from '@orot/storage';
import type { healthContextFixture } from '../../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { syntheticTurn } from '../../../storage/testSupport/toolAppendAttributionFixture';
import { openFixture, stockSender } from './overviewPossibilityFixture';

type Fixture = Awaited<ReturnType<typeof healthContextFixture>>;
type Data = Awaited<ReturnType<typeof openFixture>>;
type Send = ReturnType<typeof stockSender>['send'];
const now = '2026-10-05T00:00:00.000Z';
export const earlierAnswerId = 'earlier-literature-answer';
/** The result counts a measurement period and belongs to a conversation. */
export type ResearchPeriod = Readonly<{
  fromInclusive: string;
  toExclusive: string;
  originSession: string;
}>;

/** A sender whose Possibility uses an earlier answer that cited a saved
 * literature result (`research-1`), found with the product conversation
 * research tool and restored with the product history loader. With
 * a record ID, the result itself depends on that health record; with a
 * period, on the measurements in it and on its origin conversation. */
export function researchBackedSend(
  fixture: Fixture,
  data: Data,
  dependsOn?: string | ResearchPeriod,
) {
  const period = typeof dependsOn === 'object' ? dependsOn : undefined;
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
          originSession: period?.originSession ?? null,
        },
      ],
      await storage.currentGeneration(),
      undefined,
      period && { id: period.originSession, version: 0 },
    );
    if (typeof dependsOn === 'string')
      await data.database.execute(
        "INSERT INTO research_artifact_sources VALUES (1, 'health_observation', ?)",
        [dependsOn],
      );
    if (period)
      await data.database.execute(
        "INSERT INTO research_artifact_periods VALUES (1, 'measurements', ?, ?)",
        [
          localQueryTimestampKey(period.fromInclusive),
          localQueryTimestampKey(period.toExclusive),
        ],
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
