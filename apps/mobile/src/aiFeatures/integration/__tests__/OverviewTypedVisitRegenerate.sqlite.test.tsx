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
  routesRegeneration,
  stockConversationTemplateTransport,
} from '../testSupport/stockConversationTemplateTransport';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { OverviewVisitArtifactBoundary } from '../../../routes/overview/OverviewOwnedArtifacts';
import { conversationIntentRequests } from '../conversationIntent';
import type { AiFeatureServices } from '../featureServices';
import { loadSavedVisitQuestionState } from '../savedVisitQuestions';
import { createLocalHealthEvidenceRepository } from '../../../healthEvidence/localEvidenceRepository';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import {
  expectTypedVisitSaved,
  installTypedVisitReviewedSave,
} from '../testSupport/typedVisitReviewedSave';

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
const regenerate = '진료 질문 다시 만들어 줘. 검사 전에 준비할 것도 넣어 줘';
// Past symptom context must not skip routing for an explicit request.
const pastContext = '지난달 가슴 통증 기록을 바탕으로 진료 질문 다시 만들어 줘';
const aboutWidget = '진료 질문 위젯은 어떤 기준으로 질문을 골라?';
const ordinaryAnswer = '기록과 예약을 바탕으로 질문을 골라요.';
const questionText = '검사 전에 준비할 것이 있나요?';

async function submit(prompt: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}

/** The At a Glance composer and its Visit Questions widget button must reach
 * the same executor, render one widget result, and save through the same
 * writer. A model-chosen ordinary request stays an ordinary reply. */
test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    (['typed', 'past-context', 'widget'] as const).map(
      method => [adapter, method] as const,
    ),
  ),
)('%s At a Glance %s Visit Questions request', async (adapter, method) => {
  jest.clearAllMocks();
  const transport = stockConversationTemplateTransport(
    adapter,
    (prompt, guidance) =>
      (prompt === regenerate || prompt === pastContext) &&
      routesRegeneration(guidance)
        ? 'visit-questions'
        : 'ordinary',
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
  try {
    await feature.mount();
    const typed =
      method === 'widget'
        ? undefined
        : method === 'typed'
          ? regenerate
          : pastContext;
    if (typed) await submit(typed);
    else {
      const create = 'overview-artifact-visit-questions-create';
      await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
      await fireEvent.press(screen.getByTestId(create));
    }
    expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
    expect(screen.getAllByTestId('inline-visit-review')).toHaveLength(1);
    expect(screen.getByDisplayValue(questionText)).toBeVisible();
    expect(transport.proposals).toEqual(typed ? [typed] : []);
    expect(generate).toHaveBeenCalledTimes(1);
    // The typed topic reaches the same executor as the widget's own request.
    expect(generate.mock.calls[0]![0].request).toBe(
      typed ?? conversationIntentRequests['visit-questions'],
    );
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);

    const select = screen.getByTestId('inline-visit-select-0');
    if (select.props.accessibilityState?.checked !== true)
      await fireEvent.press(select);
    await fireEvent.press(screen.getByTestId('inline-visit-save'));
    await expectTypedVisitSaved(feature.database(), visit.id, questionText);
    expect(defaultVisitQuestionRouteOperations.save).toHaveBeenCalledTimes(1);

    await submit(aboutWidget);
    await waitFor(() => expect(ragRunner).toHaveBeenCalledTimes(1));
    expect(ragRunner.mock.calls[0]![0].question).toBe(aboutWidget);
    expect(transport.proposals.at(-1)).toBe(aboutWidget);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(screen.getAllByTestId('inline-visit-review')).toHaveLength(1);

    // The saved set reopens from storage in the same widget, without a new run.
    await feature.reopen();
    expect(await screen.findByText(questionText)).toBeVisible();
    expect(generate).toHaveBeenCalledTimes(1);
    expect(defaultVisitQuestionRouteOperations.save).toHaveBeenCalledTimes(1);
  } finally {
    await feature.close();
    jest.restoreAllMocks();
  }
});
