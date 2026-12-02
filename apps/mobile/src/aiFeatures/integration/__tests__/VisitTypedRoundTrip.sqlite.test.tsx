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
import { t } from '../../../i18n';
import type { runRagConversationTurn } from '../../../ragConversation/service';
import {
  expectTypedVisitSaved,
  installTypedVisitReviewedSave,
  saveTypedVisitReview,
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

async function submit(prompt: string) {
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    prompt,
  );
  await fireEvent(screen.getByTestId('rag-conversation-send'), 'composerPress');
}

test.each(
  conversationTemplateAdapters.flatMap(adapter =>
    (['typed', 'shortcut'] as const).map(method => [adapter, method] as const),
  ),
)(
  '%s %s Visit request and typed follow-up retain inline questions across SQLite reopen',
  async (adapter, method) => {
    jest.clearAllMocks();
    const questionText = '합성 확인 질문을 남길까요?';
    const followup = '검사 전에 준비할 게 있는지도 질문에 넣어 줘';
    const followupQuestion = '검사 전에 준비할 것이 있나요?';
    const rationale = '합성 복원 근거를 확인해요.';
    const direct =
      '검사 결과와 기록을 참고해서 다음 진료 때 가져갈 질문을 정리해 줄래?';
    const ordinary = '진료 질문 기능이 어떤 건지 설명해 줘';
    const ordinaryAnswer = '진료 전에 물어볼 내용을 정리하는 기능이에요.';
    const transport = stockConversationTemplateTransport(adapter, prompt =>
      prompt === followup
        ? 'visit-questions-followup'
        : prompt === direct
          ? 'visit-questions'
          : 'ordinary',
    );
    const ragRunner: typeof runRagConversationTurn = async options => {
      expect(options.question).toBe(ordinary);
      expect(options.entryIntent).toBe('conversation');
      options.onValidatedEvidence?.([]);
      return { status: 'answer', answer: ordinaryAnswer, citations: [] };
    };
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
      installTypedVisitReviewedSave(repository, selectedRecord);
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
      if (method === 'typed') await submit(direct);
      else
        await fireEvent.press(
          screen.getByTestId('conversation-open-visit-questions'),
        );
      const proposals = method === 'typed' ? [direct] : [];
      expect(transport.proposals).toEqual(proposals);
      const heading = t('visitQuestions.inline.title');
      expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
      expect(screen.queryByText(heading)).toBeNull();
      expect(screen.getByDisplayValue(questionText)).toBeVisible();
      await fireEvent.press(screen.getByTestId('inline-visit-select-0'));

      expect(screen.getByTestId('inline-visit-save')).toBeEnabled();
      expect(
        screen.queryByTestId('conversation-bookmark-visit-questions'),
      ).toBeNull();

      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      );
      await submit(ordinary);
      // A matched response fragment mounts at zero opacity before its fade.
      await waitFor(() => {
        expect(
          screen.getByText(ordinaryAnswer, { exact: false }),
        ).toBeVisible();
      });
      expect(screen.getAllByTestId('inline-visit-review')).toHaveLength(1);
      await submit(followup);
      expect(await screen.findByDisplayValue(followupQuestion)).toBeVisible();
      expect(
        defaultVisitQuestionRouteOperations.loadAppointment,
      ).toHaveBeenLastCalledWith(expect.any(String), appointment.id);
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        3,
      );
      expect(transport.proposals).toEqual([...proposals, ordinary, followup]);
      expect(defaultVisitQuestionRouteOperations.save).not.toHaveBeenCalled();
      await expectTypedVisitSaved(feature.database(), appointment.id);
      const savedQuestion = method === 'typed' ? followupQuestion : undefined;
      const attempts = transport.calls();
      if (savedQuestion) {
        await saveTypedVisitReview(savedQuestion);
        await expectTypedVisitSaved(
          feature.database(),
          appointment.id,
          savedQuestion,
        );
      }
      await feature.reopen();
      await expectTypedVisitSaved(
        feature.database(),
        appointment.id,
        savedQuestion,
      );
      expect(await screen.findAllByTestId('inline-visit-review')).toHaveLength(
        2,
      );
      expect(screen.queryByText(heading)).toBeNull();
      expect(screen.getByText(questionText)).toBeVisible();
      expect(screen.getByText(followupQuestion)).toBeVisible();
      expect(screen.getAllByText(rationale)).toHaveLength(2);
      expect(screen.queryByTestId('inline-visit-save')).toBeNull();
      expect(
        screen.queryByTestId('conversation-preview-archived-visit-questions'),
      ).toBeNull();
      expect(
        defaultVisitQuestionRouteOperations.generate,
      ).toHaveBeenCalledTimes(2);
      expect(defaultVisitQuestionRouteOperations.save).toHaveBeenCalledTimes(
        savedQuestion ? 1 : 0,
      );
      expect(transport.calls()).toBe(attempts);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
