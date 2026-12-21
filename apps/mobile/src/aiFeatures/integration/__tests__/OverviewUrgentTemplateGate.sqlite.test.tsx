import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import { submitOverviewPrompt as submit } from '../testSupport/submitOverviewPrompt';
import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { withUnownedBookmarkCatalogFixture } from '../../../storage/testSupport/unownedBookmarkCatalogFixture';
import { screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../../agent/visitQuestions/testSupport/persistenceFixtures';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../testSupport/featureServiceFixtures';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import {
  stockApiUrgentTemplateTransport,
  urgentApiTemplateAdapters,
  type OutboundApproval,
} from '../testSupport/stockApiUrgentTemplateTransport';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { OverviewVisitArtifactBoundary } from '../../../routes/overview/OverviewOwnedArtifacts';
import type { AiFeatureServices } from '../featureServices';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import {
  expectTypedVisitSaved,
  installTypedVisitReviewedSave,
} from '../testSupport/typedVisitReviewedSave';
import {
  overviewLayer2VisitCases,
  overviewUrgentVisitRequests as urgent,
  routedVisitRequests,
} from '../testSupport/urgentTemplateKindRequests';
jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../visitQuestionsRouteOperations', () =>
  require('../../../../test-support/visitQuestionOperationsMock').visitQuestionOperationsMock(
    { withSave: true },
  ),
);
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();
const visit = { ...appointment, effectiveAt: '2035-11-01T00:00:00Z' };
const questionText = '검사 전에 준비할 것이 있나요?';
type RouterChoice = () =>
  string | { intent: string; urgency?: 'urgent' | 'not-urgent' };

/** Mounts At a Glance and configures the native router choice. */
async function mountForcedVisitRoute(
  adapter:
    | (typeof conversationTemplateAdapters)[number]
    | (typeof urgentApiTemplateAdapters)[number],
  routerChoice: RouterChoice = () => ({
    intent: 'visit-questions',
    urgency: 'not-urgent',
  }),
) {
  jest.clearAllMocks();
  const transport =
    adapter === 'claude' || adapter === 'gemini'
      ? stockApiUrgentTemplateTransport(adapter)
      : stockConversationTemplateTransport(adapter, routerChoice);
  const ragRunner = jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async options => {
    options.onValidatedEvidence?.([]);
    return { status: 'answer', answer: '합성 응답', citations: [] };
  });
  const consent = {
    authorize: jest.fn(
      async (_request: OutboundApproval) => 'authorized' as const,
    ),
  };
  let loadSaved: AiFeatureServices['loadSavedVisitQuestions'] | undefined;
  const feature = await createMountedShortcutRoundTrip(
    async database => {
      const repository = createRecordRepository(database);
      if (!(await repository.get('appointment', visit.id)))
        await repository.put('appointment', visit);
      const record = (await repository.get('appointment', visit.id))!;
      installTypedVisitReviewedSave(repository, record);
      const data = localData([]).data;
      const dependencies = {
        ragRunner,
        externalQueryConsent: { authorize: async () => 'denied' as const },
        loadLocalData: async () => ({
          ...data,
          openConversationArtifactStorage: async () =>
            createConversationArtifactStorage(database),
          repository: {
            ...data.repository,
            readRecord: repository.get.bind(repository),
          },
        }),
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
        registry: new LocalEvidenceReferenceRegistry(),
        loadSaved: async () => ({
          status: 'ready',
          appointmentId: visit.id,
          questions: [],
          caveats: [],
          restorationNotice: '',
        }),
        registerSource: services.registerVisitQuestionSource,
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
        services: { ...services, prepareVisitQuestionTurn },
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
  const generate = jest
    .mocked(defaultVisitQuestionRouteOperations.generate)
    .mockImplementation(async input => {
      await input.beforeResearch?.();
      return {
        status: 'ready',
        questions: [
          {
            kind: 'clarification',
            questionText,
            rationale: '합성 근거를 확인해요.',
            priority: 'important',
            citations: [],
          },
        ],
        caveats: [],
        validateSource: async () => true,
      };
    });
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    subscribe: () => () => {},
    begin: async () => true,
    isActive: async () => true,
    end: () => {},
  });
  return { feature, transport, ragRunner, consent, generate };
}
test.each(
  [...conversationTemplateAdapters, ...urgentApiTemplateAdapters].flatMap(
    adapter =>
      (adapter === 'claude' || adapter === 'gemini'
        ? [...urgent, ...routedVisitRequests]
        : urgent
      ).map(request => [adapter, request] as const),
  ),
)('%s skips templates on the ordinary route: %s', async (adapter, request) => {
  const { feature, transport, ragRunner, consent, generate } =
    await mountForcedVisitRoute(adapter);
  try {
    await feature.mount();
    await submit(request);
    await waitFor(() => expect(ragRunner).toHaveBeenCalledTimes(1));
    expect(ragRunner.mock.calls[0]![0].question).toBe(request);
    expect(transport.proposals).toEqual([]);
    if ('assertOrdinarySelection' in transport) {
      transport.assertOrdinarySelection(
        ragRunner.mock.calls[0]![0].workflow.execution,
        request,
        consent.authorize.mock.calls,
      );
    } else expect(consent.authorize).not.toHaveBeenCalled();
    expect(generate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('inline-visit-review')).toBeNull();
    expect(defaultVisitQuestionRouteOperations.save).not.toHaveBeenCalled();
    await expectTypedVisitSaved(feature.database(), visit.id);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});

test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    overviewLayer2VisitCases.map(entry => [adapter, ...entry] as const),
  ),
)(
  '%s handles Layer-2 deferred request (urgency=%s, allow=%s): %s',
  async (adapter, request, urgency, allow) => {
    const { feature, transport, ragRunner, generate } =
      await mountForcedVisitRoute(adapter, () => ({
        intent: 'visit-questions',
        urgency: urgency as 'urgent' | 'not-urgent',
      }));
    try {
      await feature.mount();
      await submit(request);
      if (allow) {
        expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
        expect(screen.getAllByTestId('inline-visit-review')).toHaveLength(1);
        expect(generate).toHaveBeenCalledTimes(1);
        expect(generate.mock.calls[0]![0].request).toBe(request);
        expect(ragRunner).not.toHaveBeenCalled();
      } else {
        await waitFor(() => expect(ragRunner).toHaveBeenCalledTimes(1));
        expect(generate).not.toHaveBeenCalled();
        expect(screen.queryByTestId('inline-visit-review')).toBeNull();
      }
      expect(transport.proposals).toEqual([request]);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
