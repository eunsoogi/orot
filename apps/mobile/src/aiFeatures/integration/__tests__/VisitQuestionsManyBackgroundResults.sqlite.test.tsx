import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { mockNativeModulePerTest } from '../../../../test-support/installNativeModule';
import { sha256 } from '../testSupport/storedVisitTurn';
import { watchAppSwitches } from '../../../routes/overview/testSupport/overviewAppSwitches';
import { installExecutionPhases } from '../../../routes/overview/testSupport/syntheticExecutionPhases';
import { withUnownedBookmarkCatalogFixture } from '../../../storage/testSupport/unownedBookmarkCatalogFixture';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { createBoundedVisitQuestionChunkBuilder } from '../../../agent/visitQuestions/boundedEvidenceChunks';
import { mapRagHitToVisitQuestionEvidence } from '../../../agent/visitQuestions/evidence';
import { createLocalEvidenceData } from '../../../healthEvidence/localEvidenceData';
import { OverviewVisitArtifactBoundary } from '../../../routes/overview/OverviewOwnedArtifacts';
import type { AiFeatureServices } from '../featureServices';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import { installTypedVisitReviewedSave } from '../testSupport/typedVisitReviewedSave';
import {
  buildVisitQuestionCandidates,
  buildVisitTestLocalData,
  readPriorAiResultsInPagesOfEight,
  seedPriorAiResultsForVisit,
  VISIT_QUESTION_TEXTS,
} from '../../../storage/testSupport/visitBackgroundEvidenceFixture';

jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../visitQuestionsRouteOperations', () =>
  require('../../../../test-support/visitQuestionOperationsMock').visitQuestionOperationsMock(
    { withSave: true },
  ),
);
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture({
  protectedDataAvailable: async () => true,
});

const setFingerprint = mockNativeModulePerTest('OrotConsentFingerprint');
const visit = { ...appointment, effectiveAt: '2035-11-01T00:00:00Z' };

test.each([25, 50])(
  'At a Glance and Conversation cards show, preserve across AppState switches, and save questions with 1-3 citations after %i prior AI results',
  async count => {
    jest.clearAllMocks();
    setFingerprint({ sha256: async (text: string) => sha256(text) });
    const expectShownThroughout = watchAppSwitches();
    const emitPhase = installExecutionPhases();
    stockConversationTemplateTransport('apple', () => 'visit-questions');
    const consent = { authorize: jest.fn(async () => 'authorized' as const) };
    let loadSaved: AiFeatureServices['loadSavedVisitQuestions'] | undefined;
    let backgroundItems: Awaited<
      ReturnType<typeof readPriorAiResultsInPagesOfEight>
    >['background'] = [];
    let citationItems: Awaited<
      ReturnType<typeof seedPriorAiResultsForVisit>
    >['citationItems'] = [];
    const registry = new LocalEvidenceReferenceRegistry();

    const feature = await createMountedShortcutRoundTrip(
      async database => {
        const seeded = await seedPriorAiResultsForVisit(database, count, 0);
        citationItems = seeded.citationItems;
        const repository = createRecordRepository(database);
        await repository.put('appointment', visit);
        const record = (await repository.get('appointment', visit.id))!;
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
        citationItems = await Promise.all(
          hits.map(
            async hit =>
              (await mapRagHitToVisitQuestionEvidence(repository, hit)).item,
          ),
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
        const dependencies = {
          ragRunner: jest.fn(async () => ({
            status: 'answer' as const,
            answer: 'ordinary',
            citations: [],
          })),
          externalQueryConsent: { authorize: async () => 'denied' as const },
          loadLocalData: async () =>
            buildVisitTestLocalData(
              database,
              createConversationArtifactStorage(database),
            ),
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
            appointmentId: visit.id,
            questions: [],
            caveats: [],
            restorationNotice: '',
          }),
          registerSource: read.registerSource,
        });
        jest
          .mocked(defaultVisitQuestionRouteOperations.loadAppointment)
          .mockResolvedValue(record);
        jest
          .mocked(openSavedGeneratedReportReferences)
          .mockResolvedValue(
            withUnownedBookmarkCatalogFixture(
              createConversationArtifactStorage(database),
            ),
          );
        return {
          services: {
            ...services,
            prepareVisitQuestionTurn,
            resolveSource: ref =>
              registry.resolve(ref) ?? services.resolveSource(ref),
          },
          dependencies,
          consent,
        };
      },
      {
        home: () => (
          <OverviewVisitArtifactBoundary
            appointment={visit}
            appointmentState="ready"
            loadSaved={loadSaved}
            render={widget => <>{widget}</>}
          />
        ),
      },
    );

    jest
      .mocked(defaultVisitQuestionRouteOperations.generate)
      .mockImplementation(async input => {
        await input.beforeResearch?.();
        expect(backgroundItems).toHaveLength(count);
        expect(citationItems).toHaveLength(3);
        const candidates = buildVisitQuestionCandidates(
          citationItems,
          backgroundItems,
          3,
        );
        return {
          status: 'ready',
          questions: candidates.map(({ identity: _id, ...rest }) => rest),
          caveats: [],
          validateSource: async () => true,
        };
      });
    try {
      await feature.mount();
      const create = 'overview-artifact-visit-questions-create';
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));

      expect(
        await screen.findByTestId(
          'inline-visit-review',
          {},
          { timeout: 10_000 },
        ),
      ).toBeVisible();
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        count + 1,
      );
      const texts = VISIT_QUESTION_TEXTS.slice(0, 3);
      for (const text of texts) expect(screen.getByText(text)).toBeVisible();
      expect(screen.queryByText('결과를 준비하지 못했어요.')).toBeNull();

      for (const idx of [0, 1, 2]) {
        const box = screen.getByTestId(`inline-visit-select-${idx}`);
        expect(box).toBeEnabled();
        if (box.props.accessibilityState?.checked !== true)
          await fireEvent.press(box);
      }
      await waitFor(() =>
        expect(screen.getByTestId('inline-visit-save')).toBeEnabled(),
      );
      await fireEvent.press(screen.getByTestId('inline-visit-save'));
      await waitFor(() =>
        expect(defaultVisitQuestionRouteOperations.save).toHaveBeenCalledTimes(
          1,
        ),
      );
      const repo = createRecordRepository(feature.database());
      await waitFor(async () => {
        const rows = await repo.list('visit_question');
        expect(rows.map(row => row.questionText).sort()).toEqual(
          [...texts].sort(),
        );
      });
      // Leaving, locking, and returning do not clear or replace shown questions.
      await expectShownThroughout(texts, emitPhase);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
