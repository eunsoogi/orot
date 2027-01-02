import { visitAppointmentRevision } from '../../../agent/visitQuestions/visitAppointmentRevision';
import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createResearchArtifactStorage } from '../../../storage/researchArtifactStorage';
import { createResearchArtifactDiscovery } from '../researchArtifactDiscovery';
import { createAiFeatureServices } from '../featureServices';
import { localData, consent } from './featureServiceFixtures';
import { preparedContext } from '../../../agent/visitQuestions/testSupport/workflowFixtures';
import { candidate } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { saveVisitQuestionRoute } from '../visitQuestionsRouteSave';
import { saveReviewedVisitQuestions } from '../../../agent/visitQuestions/persistence';

type SaveInput = Parameters<typeof saveVisitQuestionRoute>[0];

/** Save reviewed questions through the production route, over a visit that is
 * already prepared and has no evidence of its own. */
export function saveQuestionsOfPreparedVisit(input: {
  readonly prepared: { readonly appointment: SaveInput['appointment'] };
  readonly records: ReturnType<typeof createRecordRepository>;
  readonly questions: SaveInput['questions'];
  readonly resolveSource: SaveInput['resolveSource'];
}) {
  const { prepared, records: repository } = input;
  const { appointment } = prepared;
  const evidence = {
    batch: { items: [], coverage: [], conflicts: [] },
    metadataByCitation: new Map(),
    memoryStatus: 'no_matching_current_memory' as const,
  };
  return saveVisitQuestionRoute(
    {
      appointment,
      questions: input.questions,
      caveats: [],
      expectedSavedQuestions: [],
      resolveSource: input.resolveSource,
    },
    async () => ({
      prepareUpcomingVisitQuestionContext: async () =>
        ({
          ...prepared,
          evidence,
          saveReviewedQuestions: (questions: SaveInput['questions']) =>
            saveReviewedVisitQuestions({
              appointmentId: appointment.id,
              expectedSavedQuestions: [],
              expectedAppointmentRevision:
                visitAppointmentRevision(appointment),
              questions,
              evidence,
              repository,
              now: '2026-10-07T04:00:00.000Z',
            }),
        }) as never,
    }),
  );
}

/** Find one saved publication with the research tool, and save a reviewed visit
 * question that cites it through the production route. */
export async function saveQuestionOnResearch(database: SqlDatabase) {
  const research = createResearchArtifactStorage(database);
  await research.append(
    [
      {
        createdAt: '2026-10-05T00:00:00.000Z',
        originFeature: 'medical_literature',
        providerId: null,
        modelId: null,
        source: {
          kind: 'publication',
          status: 'historical_snapshot',
          retrievedAt: '2026-10-05T00:00:00.000Z',
          title: 'Synthetic study for visit',
          url: 'https://europepmc.org/article/MED/123',
        },
        generatedText: null,
      },
    ],
    await research.currentGeneration(),
  );
  const data = Object.assign(localData([]).data, {
    researchArtifactDiscovery: async () =>
      createResearchArtifactDiscovery(createResearchArtifactStorage(database)),
  });
  const services = createAiFeatureServices(consent, {
    loadLocalData: async () => data,
  });
  const generated = await services.generatedArtifactTools!();
  const tool = generated.tools.find(
    entry => entry.id === 'local-research-artifacts',
  );
  if (!tool) throw new Error('Missing research tool');
  const signal = new AbortController().signal;
  const found = await tool.search({
    operationRunId: 'visit',
    operationKey: 'search',
    input: { query: 'synthetic study for visit' },
    allowedScope: { sourceKinds: ['generated_artifact'] },
    resultLimit: 3,
    maxPayloadBytes: 10000,
    signal,
  });
  if ('status' in found) throw new Error('Unexpected consent');
  expect(found.items).toHaveLength(1);
  const source = found.items[0]!;
  const prepared = preparedContext();
  const records = createRecordRepository(database);
  await records.put('appointment', prepared.appointment);
  const result = await saveQuestionsOfPreparedVisit({
    ...{ prepared, records },
    questions: [{ ...candidate, citations: [source] }],
    resolveSource: services.resolveSource,
  });
  expect(result.questions).toHaveLength(1);
  const questionId = 'synthetic-question-1';
  expect(await records.get('visit_question', questionId)).toMatchObject({
    generatedArtifactSources: [
      expect.objectContaining({
        kind: 'generated_research',
        type: 'research_publication',
      }),
    ],
  });
  return { research, data, records, prepared, questionId, signal };
}
