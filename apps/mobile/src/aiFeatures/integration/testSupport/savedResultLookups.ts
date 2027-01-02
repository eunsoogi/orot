import { healthObservation } from '../../../../../../packages/storage/__tests__/localQueryTestSupport';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { registerHealthContextEvidence } from '../healthContextEvidence';
import { captureSymptomSummarySources } from '../symptomSummarySources';
import type { HealthLookupApp } from './healthLookupApp';

type Write = (app: HealthLookupApp) => Promise<unknown>;
const at = '2026-09-05T00:00:00.000Z';
const model = {
  ...{ providerId: 'synthetic', modelId: 'synthetic', modelName: 'Synthetic' },
};
/** Only the text of a saved result holds the second word. */
const sought = 'zebra';
export const savedText = `${sought} Reportmarker`;
const query = (name: string) => ({
  ...{ topic: 'symptoms' as const, saved: true },
  tool: { name, arguments: { query: sought } },
});

async function saveReport({ db, repository }: HealthLookupApp) {
  const read = '2026-09-02T01:00:00Z';
  await repository.put('health_observation', {
    ...healthObservation('behind', 'heart_rate', read),
    ...{ recordedAt: read, ingestedAt: read },
  });
  const window = {
    ...{ fromInclusive: '2026-09-01T00:00:00Z', timeZone: 'UTC' },
    toExclusive: '2026-09-05T00:00:00Z',
  };
  const reader = createHealthContextReader(db);
  const registry = new LocalEvidenceReferenceRegistry();
  const cited = registerHealthContextEvidence({
    ...{ registry, read: reader },
    report: await reader(window, ['measurements']),
    scope: {
      ...{ kind: 'health_context_period', version: 1, window },
      topic: 'measurements',
    },
  });
  const captured = await captureSymptomSummarySources(
    {
      presentation: 'symptom_summary',
      hypotheses: [
        {
          ...{ title: savedText, summary: savedText, uncertainty: '' },
          supportingEvidence: [cited],
          ...{ contraryEvidence: [], missingData: [] },
        },
      ],
    },
    registry,
  );
  await createSymptomSummaryStorage(db).append({
    ...{ ...captured, ...model, inputLineage: 'complete' },
    ...{ id: 'saved-report', createdAt: at },
  });
}
async function saveAnswer({ db }: HealthLookupApp) {
  const storage = createConversationArtifactStorage(db);
  await storage.createSession('older', await storage.currentGeneration());
  const own = {
    ...{ id: 'older-answer', sessionId: 'older', createdAt: at },
    question: 'Synthetic question',
  };
  await storage.startRequest({ ...own, sessionVersion: 0 });
  await storage.append({
    ...{ ...own, answer: savedText, status: 'complete' },
    ...{ providerId: 'synthetic', modelId: 'synthetic' },
    ...{ sources: [], citations: [] },
  });
}
async function saveResearch({ db }: HealthLookupApp) {
  const research = createResearchArtifactStorage(db);
  await research.append(
    [
      {
        ...{ createdAt: at, originFeature: 'rag', generatedText: null },
        ...{ providerId: null, modelId: null },
        source: {
          ...{ kind: 'publication', title: savedText, retrievedAt: at },
          url: 'https://europepmc.org/article/MED/123',
          status: 'historical_snapshot',
        },
      },
    ],
    await research.currentGeneration(),
  );
}

/** For each saved result: the lookup that finds it, and its deletion. */
export const savedResults = {
  report: {
    lookup: query('local-generated-artifacts'),
    save: saveReport,
    remove: ({ db }) =>
      db.execute("DELETE FROM symptom_summary_runs WHERE id = 'saved-report'"),
  },
  conversation: {
    lookup: query('local-conversation-artifacts'),
    save: saveAnswer,
    remove: ({ db }) =>
      createConversationArtifactStorage(db).deleteSession('older'),
  },
  research: {
    lookup: query('local-research-artifacts'),
    save: saveResearch,
    remove: ({ db }) => db.execute('DELETE FROM research_artifacts'),
  },
} satisfies Record<
  string,
  Readonly<{ lookup: object; save: Write; remove: Write }>
>;
export const savedResultNames = Object.keys(
  savedResults,
) as (keyof typeof savedResults)[];
