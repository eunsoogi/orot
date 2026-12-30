import { createRecordRepository, type SqlDatabase } from '@orot/storage';
import { createBoundedVisitQuestionChunkBuilder } from '../../../agent/visitQuestions/boundedEvidenceChunks';
import {
  mapRagHitToVisitQuestionEvidence,
  retainedVisitSource,
  visitQuestionCitationKey,
  type VisitQuestionEvidence,
} from '../../../agent/visitQuestions/evidence';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { withUnownedBookmarkCatalogFixture } from '../../../storage/testSupport/unownedBookmarkCatalogFixture';
import {
  buildVisitQuestionCandidates,
  buildVisitTestLocalData,
  readPriorAiResultsInPagesOfEight,
  seedPriorAiResultsForVisit,
} from '../../../storage/testSupport/visitBackgroundEvidenceFixture';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import {
  createAiFeatureServices,
  type AiFeatureServices,
} from '../featureServices';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { installTypedVisitReviewedSave } from './typedVisitReviewedSave';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';

export const UPCOMING_TEST_VISIT = {
  ...appointment,
  effectiveAt: '2035-11-01T00:00:00Z',
};

/** Prepare a mounted SQLite Visit Questions scene with N prior AI results read in pages of 8. */
export function createMountedVisitBackgroundSetup(count: number) {
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const registry = new LocalEvidenceReferenceRegistry();
  let seededOnce = false;
  let loadSaved: AiFeatureServices['loadSavedVisitQuestions'] | undefined;
  let backgroundItems: Awaited<
    ReturnType<typeof readPriorAiResultsInPagesOfEight>
  >['background'] = [];
  let cited: VisitQuestionEvidence[] = [];
  let registerSource: Awaited<
    ReturnType<typeof readPriorAiResultsInPagesOfEight>
  >['registerSource'];

  const setup = async (database: SqlDatabase) => {
    const repository = createRecordRepository(database);
    const storage = createConversationArtifactStorage(database);
    if (!seededOnce) {
      seededOnce = true;
      const seeded = await seedPriorAiResultsForVisit(database, count, 0);
      await repository.put('appointment', UPCOMING_TEST_VISIT);
      const record = (await repository.get(
        'appointment',
        UPCOMING_TEST_VISIT.id,
      ))!;
      const evidenceData = createLocalEvidenceData(database);
      const chunks = await evidenceData.loadCurrentChunks(
        seeded.citationItems.map(item => ({
          kind: 'evidence_span' as const,
          id: item.evidenceId,
        })),
      );
      const hits = chunks.map(chunk => ({
        chunk,
        score: 1,
        lexicalRank: null,
        vectorRank: null,
      }));
      cited = await Promise.all(
        hits.map(hit => mapRagHitToVisitQuestionEvidence(repository, hit)),
      );
      const buildChunks = createBoundedVisitQuestionChunkBuilder(
        async () => evidenceData,
      );
      installTypedVisitReviewedSave(repository, record, {
        context: {
          rag: { index: jest.fn(), search: jest.fn(async () => hits) },
          buildChunks,
        },
      });
      const read = await readPriorAiResultsInPagesOfEight({
        database,
        storage: seeded.storage,
        data: seeded.data,
        registry,
        expectedCount: count,
      });
      backgroundItems = read.background;
      registerSource = read.registerSource;
    }
    const record = (await repository.get(
      'appointment',
      UPCOMING_TEST_VISIT.id,
    ))!;
    const dependencies = {
      ragRunner: jest.fn(async () => ({
        status: 'answer' as const,
        answer: 'ordinary',
        citations: [],
      })),
      externalQueryConsent: { authorize: async () => 'denied' as const },
      loadLocalData: async () => buildVisitTestLocalData(database, storage),
    };
    const services = createAiFeatureServices(consent, dependencies);
    loadSaved = appointmentId =>
      loadSavedVisitQuestionState({
        appointmentId,
        records: repository,
        sourceReader: createLocalHealthEvidenceRepository(database),
        registry: new LocalEvidenceReferenceRegistry(),
      });
    const prepareVisitQuestionTurn = createConversationVisitTurn({
      loadLocalData: dependencies.loadLocalData,
      registry,
      loadSaved: async () => ({
        status: 'ready',
        appointmentId: UPCOMING_TEST_VISIT.id,
        questions: [],
        caveats: [],
        restorationNotice: '',
      }),
      registerSource,
    });
    jest
      .mocked(defaultVisitQuestionRouteOperations.loadAppointment)
      .mockResolvedValue(record);
    jest
      .mocked(openSavedGeneratedReportReferences)
      .mockResolvedValue(withUnownedBookmarkCatalogFixture(storage));
    return {
      services: {
        ...services,
        loadSavedVisitQuestions: loadSaved,
        prepareVisitQuestionTurn,
        resolveSource: (ref: Parameters<typeof registry.resolve>[0]) =>
          registry.resolve(ref) ?? services.resolveSource(ref),
      },
      dependencies,
      consent,
    };
  };

  const installGenerateMock = () =>
    jest
      .mocked(defaultVisitQuestionRouteOperations.generate)
      .mockImplementation(async input => {
        await input.beforeResearch?.();
        expect(backgroundItems).toHaveLength(count);
        expect(cited).toHaveLength(3);
        const candidates = buildVisitQuestionCandidates(
          cited.map(({ item }) => item),
          backgroundItems,
          3,
        );
        return {
          retainedSource: citation =>
            retainedVisitSource(
              cited.find(
                ({ item }) =>
                  visitQuestionCitationKey(item) ===
                  visitQuestionCitationKey(citation),
              )?.metadata,
            ),
          status: 'ready',
          questions: candidates.map(({ identity: _id, ...rest }) => rest),
          caveats: [],
        };
      });

  return {
    setup,
    installGenerateMock,
    getLoadSaved: () => loadSaved,
  };
}
