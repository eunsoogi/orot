import { fireEvent, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { appointment } from '../../../agent/visitQuestions/testing/persistenceFixtures';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { apple, localData, selectionStore } from '../featureServiceFixtures';
import { createConversationVisitTurn } from '../conversationVisitTurn';
import { LocalEvidenceReferenceRegistry } from '../evidenceRegistry';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { t } from '../../../i18n';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../../ragConversation/conversationExecutionNative');
jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../conversationNativeSelectionWitness', () => ({
  captureNativeConversationSelectionWitness: () => () => () => true,
}));
jest.mock('../visitQuestionsRouteOperations', () => ({
  defaultVisitQuestionRouteOperations: {
    loadAppointment: jest.fn(),
    generate: jest.fn(),
    save: jest.fn(),
  },
}));

test('typed Visit requests and follow-ups retain their inline questions across SQLite reopen', async () => {
  const questionText = '합성 확인 질문을 남길까요?';
  const followup = '검사 전에 준비할 게 있는지도 질문에 넣어 줘';
  const followupQuestion = '검사 전에 준비할 것이 있나요?';
  const rationale = '합성 복원 근거를 확인해요.';
  let proposal = 'visit-questions';
  const generate = jest.fn(async (request: LanguageModelRequest) => {
    if (
      request.tools?.some(tool => tool.name === 'propose_conversation_template')
    )
      return providerSuccess({
        text: '',
        toolCalls: [
          {
            id: 'proposal',
            name: 'propose_conversation_template',
            arguments: { intent: proposal },
          },
        ],
        finishReason: 'tool_calls' as const,
      });
    return providerSuccess({
      text: 'ALLOW',
      toolCalls: [],
      finishReason: 'complete' as const,
    });
  });
  const provider = { ...apple.provider, generate, stream: undefined };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(async database => {
    const repository = createRecordRepository(database);
    if (!(await repository.get('appointment', appointment.id)))
      await repository.put('appointment', {
        ...appointment,
        effectiveAt: '2035-11-01T00:00:00Z',
      });
    const selectedRecord = (await repository.get(
      'appointment',
      appointment.id,
    ))!;
    const selection = { providerId: provider.id, modelId: apple.modelId };
    const data = localData([]).data;
    const dependencies = {
      selectedAi: {
        selectionStore: selectionStore(selection),
        loadAppleOption: async () => ({ ...apple, provider }),
      },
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
    const prepareVisitQuestionTurn = createConversationVisitTurn({
      loadLocalData: dependencies.loadLocalData,
      registry: new LocalEvidenceReferenceRegistry(),
      loadSaved: async () => ({
        status: 'ready',
        appointmentId: appointment.id,
        questions: [],
        caveats: [],
        restorationNotice: '',
      }),
      registerSource: services.registerVisitQuestionSource,
    });
    jest
      .mocked(defaultVisitQuestionRouteOperations.loadAppointment)
      .mockResolvedValue(selectedRecord);
    jest
      .mocked(openSavedGeneratedReportReferences)
      .mockResolvedValue(createConversationArtifactStorage(database));
    return {
      services: { ...services, prepareVisitQuestionTurn },
      dependencies,
      consent,
    };
  });
  jest
    .mocked(defaultVisitQuestionRouteOperations.generate)
    .mockImplementation(async input => {
      await input.beforeResearch?.();
      return {
        status: 'ready',
        questions: [
          {
            kind: 'clarification',
            questionText:
              input.request === followup ? followupQuestion : questionText,
            rationale,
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
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      '다음 진료에서 물어볼 질문을 준비해 줘',
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    expect(
      generate.mock.calls.filter(([request]) =>
        request.tools?.some(
          tool => tool.name === 'propose_conversation_template',
        ),
      ),
    ).toHaveLength(1);
    const heading = t('visitQuestions.inline.title');
    expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
    expect(screen.queryByText(heading)).toBeNull();
    expect(screen.getByDisplayValue(questionText)).toBeVisible();
    await fireEvent.press(screen.getByTestId('inline-visit-select-0'));

    expect(screen.getByTestId('inline-visit-save')).toBeEnabled();
    expect(
      screen.queryByTestId('conversation-bookmark-visit-questions'),
    ).toBeNull();

    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
    proposal = 'visit-questions-followup';
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      followup,
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    expect(await screen.findByDisplayValue(followupQuestion)).toBeVisible();
    expect(
      defaultVisitQuestionRouteOperations.loadAppointment,
    ).toHaveBeenLastCalledWith(expect.any(String), appointment.id);
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(2);
    const attempts = generate.mock.calls.length;
    await feature.reopen();
    expect(await screen.findAllByTestId('inline-visit-review')).toHaveLength(2);
    expect(screen.queryByText(heading)).toBeNull();
    expect(screen.getByText(questionText)).toBeVisible();
    expect(screen.getByText(followupQuestion)).toBeVisible();
    expect(screen.getAllByText(rationale)).toHaveLength(2);
    expect(screen.queryByTestId('inline-visit-save')).toBeNull();
    expect(
      screen.queryByTestId('conversation-preview-archived-visit-questions'),
    ).toBeNull();
    expect(defaultVisitQuestionRouteOperations.generate).toHaveBeenCalledTimes(
      2,
    );
    expect(defaultVisitQuestionRouteOperations.save).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(attempts);
  } finally {
    await feature.close();
  }
});
