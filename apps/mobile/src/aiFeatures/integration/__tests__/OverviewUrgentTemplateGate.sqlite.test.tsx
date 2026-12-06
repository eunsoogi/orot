import { registerOverviewNativeSceneFixture } from '../../../routes/overview/testSupport/overviewNativeSceneFixture';
import { withUnownedBookmarkCatalogFixture } from '../../../storage/testSupport/unownedBookmarkCatalogFixture';
import { fireEvent, screen, waitFor } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { appointment } from '../../../agent/visitQuestions/testing/persistenceFixtures';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { localData } from '../featureServiceFixtures';
import {
  conversationTemplateAdapters,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';
import { createConversationVisitTurn } from '../conversationVisitTurn';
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
  everydayVisitRequests,
  nonUrgentConsciousVisitRequests,
  numeric119VisitRequests,
  urgentKindVisitRequests,
  urgentMissedVisitRequests,
  urgentVariantVisitRequests,
} from '../testSupport/urgentTemplateRequests';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../ragConversation/conversationExecutionNative');
jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../visitQuestionsRouteOperations', () => ({
  defaultVisitQuestionRouteOperations: {
    loadAppointment: jest.fn(),
    generate: jest.fn(),
    save: jest.fn(),
  },
}));
jest.setTimeout(60_000);
registerOverviewNativeSceneFixture();

const visit = { ...appointment, effectiveAt: '2035-11-01T00:00:00Z' };
const urgent = [
  '지금 숨을 못 쉬겠어요. 다음 진료 질문 다시 만들어 줘',
  '흉통이 갑자기 심해졌어요. 진료 질문 다시 만들어 줘',
  // Record and past wording once bypassed the gate through a past exception.
  '가슴 통증 있어서 기록 보고 진료 질문 만들어 줘',
  '30분째 가슴 통증이 이어져서 기록 바탕으로 진료 질문 만들어 줘',
  // A past symptom as record context also stays ordinary by design.
  '지난달 가슴 통증 기록을 바탕으로 진료 질문 다시 만들어 줘',
  // Common emergency wording the shared pattern once missed.
  ...urgentMissedVisitRequests,
  // Variants of the same families that still reached the template once.
  ...urgentVariantVisitRequests,
  // Kinds the previous matcher missed, an information question and a 119
  // call, which the high-recall floor keeps ordinary.
  ...urgentKindVisitRequests,
] as const;
const ordinaryAnswer = '기록과 예약을 바탕으로 질문을 골라요.';
const questionText = '검사 전에 준비할 것이 있나요?';

async function submit(prompt: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}

/** Mounts At a Glance with the Visit Questions widget. The router double is
 * forced to choose the template for every request it sees. */
async function mountForcedVisitRoute(
  adapter: (typeof conversationTemplateAdapters)[number],
) {
  jest.clearAllMocks();
  const transport = stockConversationTemplateTransport(
    adapter,
    () => 'visit-questions',
  );
  const ragRunner = jest.fn<
    ReturnType<typeof runRagConversationTurn>,
    Parameters<typeof runRagConversationTurn>
  >(async options => {
    options.onValidatedEvidence?.([]);
    return { status: 'answer', answer: ordinaryAnswer, citations: [] };
  });
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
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
      // The widget reads saved questions from the same SQLite writer.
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

/** Recognized urgent wording, even beside past or record words, never reaches a template, whatever the
 * router would choose: no router call, executor run, widget result, save or
 * consent request. The request stays an ordinary reply. */
test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    urgent.map(request => [adapter, request] as const),
  ),
)('%s keeps urgent request ordinary: %s', async (adapter, request) => {
  const { feature, transport, ragRunner, consent, generate } =
    await mountForcedVisitRoute(adapter);
  try {
    await feature.mount();
    await submit(request);
    await waitFor(() => expect(ragRunner).toHaveBeenCalledTimes(1));
    expect(ragRunner.mock.calls[0]![0].question).toBe(request);
    expect(transport.proposals).toEqual([]);
    expect(generate).not.toHaveBeenCalled();
    expect(screen.queryByTestId('inline-visit-review')).toBeNull();
    expect(defaultVisitQuestionRouteOperations.save).not.toHaveBeenCalled();
    await expectTypedVisitSaved(feature.database(), visit.id);
    expect(consent.authorize).not.toHaveBeenCalled();
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});

/** Wording about being conscious of something (의식하다, 무의식적), everyday
 * wording with a common word (약, 다리) and 119 as a number are not urgent. It reaches the router like any request, and the forced
 * template runs once with one widget result. */
test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    [
      ...nonUrgentConsciousVisitRequests,
      ...everydayVisitRequests,
      ...numeric119VisitRequests,
    ].map(request => [adapter, request] as const),
  ),
)('%s routes non-urgent wording: %s', async (adapter, request) => {
  const { feature, transport, ragRunner, generate } =
    await mountForcedVisitRoute(adapter);
  try {
    await feature.mount();
    await submit(request);
    expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
    expect(screen.getAllByTestId('inline-visit-review')).toHaveLength(1);
    expect(transport.proposals).toEqual([request]);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(generate.mock.calls[0]![0].request).toBe(request);
    expect(ragRunner).not.toHaveBeenCalled();
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
