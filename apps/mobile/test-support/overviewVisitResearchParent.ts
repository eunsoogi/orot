import {
  periodWindow,
  type visitHealthFixture,
} from '../src/agent/visitQuestions/testSupport/healthContextFixture';
import { LocalEvidenceReferenceRegistry } from '../src/aiFeatures/integration/evidenceRegistry';
import { localData } from '../src/aiFeatures/integration/testSupport/featureServiceFixtures';
import { registerHealthContextEvidence } from '../src/aiFeatures/integration/healthContextEvidence';
import { createResearchArtifactDiscovery } from '../src/aiFeatures/integration/researchArtifactDiscovery';
import { captureSymptomSummarySources } from '../src/aiFeatures/integration/symptomSummarySources';
import { createConversationArtifactStorage } from '../src/storage/conversationArtifactStorage';
import { createResearchArtifactStorage } from '../src/storage/researchArtifactStorage';

/** Make the saved Visit question rest only on a synthetic research result
 * whose input is the cited health period, so the storage rule removes the
 * result and the question when a counted health row is deleted. */
export function savedOnResearch() {
  let research!: ReturnType<typeof createResearchArtifactStorage>;
  const afterSave = async (
    saved: Awaited<ReturnType<typeof visitHealthFixture>>,
  ) => {
    const conversations = createConversationArtifactStorage(saved.database);
    const generation = await conversations.currentGeneration();
    const session = { id: 'synthetic-research-session', version: 0 };
    await conversations.createSession(session.id, generation);
    research = createResearchArtifactStorage(saved.database);
    const registry = new LocalEvidenceReferenceRegistry();
    const period = registerHealthContextEvidence({
      registry,
      read: saved.read,
      report: saved.report,
      scope: {
        kind: 'health_context_period',
        version: 1,
        topic: 'measurements',
        window: periodWindow,
      },
    });
    const inputs = await captureSymptomSummarySources(
      {
        presentation: 'symptom_summary',
        hypotheses: [
          {
            title: 'Synthetic',
            summary: 'Synthetic period',
            supportingEvidence: [period],
            contraryEvidence: [],
            missingData: [],
            uncertainty: '',
          },
        ],
      },
      registry,
      new AbortController().signal,
    );
    await research.append(
      [
        {
          inputSources: inputs.sources,
          createdAt: '2026-10-05T00:00:00.000Z',
          originSession: session.id,
          originFeature: 'record_conversation',
          providerId: null,
          modelId: null,
          generatedText: null,
          source: {
            kind: 'publication',
            status: 'historical_snapshot',
            retrievedAt: '2026-10-05T00:00:00.000Z',
            title: 'Synthetic research for a visit',
            url: 'https://europepmc.org/article/MED/123',
          },
        },
      ],
      await research.currentGeneration(),
      undefined,
      session,
    );
    const discovery = createResearchArtifactDiscovery(research);
    const result = await discovery.read('research-1');
    if (!result) throw new Error('Missing synthetic research');
    const [question] = await saved.records.list('visit_question');
    await saved.records.put('visit_question', {
      ...question!,
      generation: undefined,
      healthContextSources: undefined,
      evidenceSpanIds: [],
      generatedArtifactSources: [
        {
          kind: 'generated_research',
          type: 'research_publication',
          id: 'research-1',
          revision: result.metadata.revision,
        },
      ],
    });
    return Object.assign(localData([]).data, {
      readHealthContext: saved.read,
      researchArtifactDiscovery: async () => discovery,
    });
  };
  return { afterSave, research: () => research };
}
