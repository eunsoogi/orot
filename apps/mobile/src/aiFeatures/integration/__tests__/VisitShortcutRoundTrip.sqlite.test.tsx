import '../../../../test-support/mocks/conversationExecution';
import '../../../../test-support/mocks/safeArea';
import { fireEvent, screen } from '@testing-library/react-native';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { apple, selectionStore } from '../testSupport/featureServiceFixtures';
import { defaultVisitQuestionRouteOperations } from '../visitQuestionsRouteOperations';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';
import { openSavedGeneratedReportReferences } from '../../../memory/openSavedGeneratedReportReferences';
import { t } from '../../../i18n';
import { roundTripVisitTurn } from '../testSupport/roundTripVisitTurn';

jest.mock('../../../memory/openSavedGeneratedReportReferences');
jest.mock('../visitQuestionsRouteOperations', () =>
  require('../../../../test-support/visitQuestionOperationsMock').visitQuestionOperationsMock(
    { withSave: true },
  ),
);

test('real Visit shortcut commits the same inline questions after reopening SQLite without regeneration', async () => {
  const questionText = '합성 확인 질문을 남길까요?';
  const rationale = '합성 복원 근거를 확인해요.';
  const generate = jest.fn().mockResolvedValue({
    ok: true,
    value: { text: 'ALLOW', toolCalls: [], finishReason: 'complete' },
  });
  generate.mockResolvedValueOnce({
    ok: true,
    value: {
      text: '질문을 함께 준비해 볼게요.',
      toolCalls: [],
      finishReason: 'complete',
    },
  });
  const provider = { ...apple.provider, generate, stream: undefined };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(database =>
    roundTripVisitTurn(database, consent, {
      selectedAi: {
        selectionStore: selectionStore({
          providerId: provider.id,
          modelId: apple.modelId,
        }),
        loadAppleOption: async () => ({ ...apple, provider }),
      },
    }),
  );
  jest
    .mocked(defaultVisitQuestionRouteOperations.generate)
    .mockImplementation(async input => {
      await input.beforeResearch?.();
      return {
        retainedSource: () => undefined,
        status: 'ready',
        questions: [
          {
            kind: 'clarification',
            questionText,
            rationale,
            priority: 'important',
            citations: [],
          },
        ],
        caveats: [],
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
    await fireEvent.press(
      screen.getByTestId('conversation-open-visit-questions'),
    );
    const heading = t('visitQuestions.inline.title');
    expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
    expect(screen.queryByText(heading)).toBeNull();
    expect(screen.getByText(questionText)).toBeVisible();
    await fireEvent.press(screen.getByTestId('inline-visit-select-0'));

    expect(screen.getByTestId('inline-visit-save')).toBeEnabled();
    expect(
      screen.queryByTestId('conversation-bookmark-visit-questions'),
    ).toBeNull();

    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
    const attempts = generate.mock.calls.length;
    await feature.reopen();
    expect(await screen.findByTestId('inline-visit-review')).toBeVisible();
    expect(screen.queryByText(heading)).toBeNull();
    expect(screen.getByText(questionText)).toBeVisible();
    expect(screen.getByText(rationale)).toBeVisible();
    expect(screen.queryByTestId('inline-visit-save')).toBeNull();
    expect(
      screen.queryByTestId('conversation-preview-archived-visit-questions'),
    ).toBeNull();
    expect(defaultVisitQuestionRouteOperations.generate).toHaveBeenCalledTimes(
      1,
    );
    expect(defaultVisitQuestionRouteOperations.save).not.toHaveBeenCalled();
    expect(generate).toHaveBeenCalledTimes(attempts);
  } finally {
    await feature.close();
  }
});
