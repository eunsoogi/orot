import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AiFeatureFlowScreen } from '../AiFeatureFlowScreen';
import { AiFeatureSharedNavigationStateProvider } from '../AiFeatureSharedNavigationState';
import { createAiFeatureServices } from '../featureServices';
import { useConversationSessions } from '../../../ragConversation/ConversationSessionsContext';
import { Pressable, Text } from 'react-native';

function SelectAndReturn() {
  const store = useConversationSessions();
  return (
    <Pressable
      testID="change-selection"
      onPress={() => {
        const original = store.getSnapshot().activeId;
        store.create();
        store.select(original);
      }}
    >
      <Text>Change selection</Text>
    </Pressable>
  );
}

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

test('an edited summary entry is consumed on its first turn, while follow-up stays conversation', async () => {
  const services = createAiFeatureServices({ authorize: jest.fn() });
  const send = jest.fn<
    ReturnType<typeof services.sendRagMessage>,
    Parameters<typeof services.sendRagMessage>
  >(async () => ({ status: 'no_evidence' }));
  await render(
    <AiFeatureSharedNavigationStateProvider>
      <AiFeatureFlowScreen
        route="health-summary"
        navigationRouteKey="summary-entry"
        onRouteStateChange={jest.fn()}
        onBack={jest.fn()}
        onOpenDiseaseHypotheses={jest.fn()}
        onOpenExternalEvidence={jest.fn()}
        onOpenProviderSelection={jest.fn()}
        onOpenSource={jest.fn()}
        resolveSelectedAi={async () => ({ status: 'selection-required' })}
        confirmConsent={jest.fn()}
        selectedAiRevision={0}
        services={{ ...services, sendRagMessage: send }}
        onOpenArticle={jest.fn()}
      />
    </AiFeatureSharedNavigationStateProvider>,
  );
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    '내가 수정한 지난달 요청',
  );
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
  expect(send.mock.calls[0]?.[0]).toBe('내가 수정한 지난달 요청');
  expect(send.mock.calls[0]?.[4]).toMatchObject({ intent: 'health-summary' });
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    '그 근거를 설명해 줘',
  );
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
  expect(send.mock.calls[1]?.[4]).toMatchObject({ intent: 'conversation' });
});

test('renders a validated summary in the existing conversation', async () => {
  const services = createAiFeatureServices({ authorize: jest.fn() });
  const send: typeof services.sendRagMessage = async () => ({
    status: 'answer',
    answer: '건강 기록을 요약했어요.',
    citations: [],
    healthSummary: {
      reference: {
        summaryId: 'one',
        window: {
          fromInclusive: '2026-10-01T00:00:00Z',
          toExclusive: '2026-10-05T00:00:00Z',
          timeZone: 'UTC',
        },
      },
      analysis: {
        hypotheses: [
          {
            title: '수면',
            summary: '수면 기록이에요.',
            uncertainty: '',
            missingData: [],
            supportingEvidence: [],
            contraryEvidence: [],
          },
        ],
        savedSummary: {
          status: 'saved',
          id: 'one',
          createdAt: '2026-10-05T00:00:00Z',
          modelName: 'Model',
        },
      },
    },
  });
  await render(
    <AiFeatureSharedNavigationStateProvider>
      <AiFeatureFlowScreen
        route="health-summary"
        navigationRouteKey="summary-card"
        onRouteStateChange={jest.fn()}
        onBack={jest.fn()}
        onOpenDiseaseHypotheses={jest.fn()}
        onOpenExternalEvidence={jest.fn()}
        onOpenProviderSelection={jest.fn()}
        onOpenSource={jest.fn()}
        resolveSelectedAi={async () => ({ status: 'selection-required' })}
        confirmConsent={jest.fn()}
        selectedAiRevision={0}
        services={{ ...services, sendRagMessage: send }}
        onOpenArticle={jest.fn()}
      />
    </AiFeatureSharedNavigationStateProvider>,
  );
  await fireEvent.changeText(
    screen.getByTestId('rag-conversation-input'),
    'Synthetic explicit question',
  );
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  expect(await screen.findByTestId('health-summary-card')).toBeTruthy();
  expect(screen.getByText('수면 기록이에요.')).toBeTruthy();
  expect(screen.queryByTestId('health-summary-save-status')).toBeNull();
  expect(screen.queryByText('저장됨')).toBeNull();
});

test.each([
  ['provider_configuration', 'unchanged'],
  ['consent_required', 'unchanged'],
  ['retrieval_failed', 'unchanged'],
  ['retrieval_failed', 'edited'],
  ['retrieval_failed', 'retyped'],
  ['retrieval_failed', 'different-selection'],
  ['retrieval_failed', 'different-selection-in-flight'],
  ['retrieval_failed', 'cancelled'],
] as const)(
  'routes the %s failure draft after %s input',
  async (kind, input) => {
    const services = createAiFeatureServices({ authorize: jest.fn() });
    let complete!: () => void;
    const hold = new Promise<void>(resolve => {
      complete = resolve;
    });
    const send = jest
      .fn<
        ReturnType<typeof services.sendRagMessage>,
        Parameters<typeof services.sendRagMessage>
      >()
      .mockImplementationOnce(async () => {
        if (input === 'cancelled' || input === 'different-selection-in-flight')
          await hold;
        return { status: 'failure', kind };
      })
      .mockResolvedValue({ status: 'no_evidence' });
    await render(
      <AiFeatureSharedNavigationStateProvider>
        <AiFeatureFlowScreen
          route="health-summary"
          navigationRouteKey="summary-retry"
          onRouteStateChange={jest.fn()}
          onBack={jest.fn()}
          onOpenDiseaseHypotheses={jest.fn()}
          onOpenExternalEvidence={jest.fn()}
          onOpenProviderSelection={jest.fn()}
          onOpenSource={jest.fn()}
          resolveSelectedAi={async () => ({ status: 'selection-required' })}
          confirmConsent={jest.fn()}
          selectedAiRevision={0}
          services={{ ...services, sendRagMessage: send }}
          onOpenArticle={jest.fn()}
        />
        <SelectAndReturn />
      </AiFeatureSharedNavigationStateProvider>,
    );
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      'Synthetic explicit question',
    );
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    if (input === 'cancelled' || input === 'different-selection-in-flight') {
      await waitFor(() => expect(send).toHaveBeenCalledTimes(1));
      await fireEvent.press(
        screen.getByTestId(
          input === 'cancelled'
            ? 'rag-conversation-cancel'
            : 'change-selection',
        ),
      );
      await act(async () => complete());
    }
    await waitFor(() =>
      expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
        'Synthetic explicit question',
      ),
    );
    if (input === 'different-selection')
      await fireEvent.press(screen.getByTestId('change-selection'));
    if (input === 'edited' || input === 'retyped') {
      await fireEvent.changeText(
        screen.getByTestId('rag-conversation-input'),
        'Synthetic new turn',
      );
      if (input === 'retyped')
        await fireEvent.changeText(
          screen.getByTestId('rag-conversation-input'),
          'Synthetic explicit question',
        );
    }
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(2));
    expect(send.mock.calls[1]?.[4]).toMatchObject({
      intent: input === 'unchanged' ? 'health-summary' : 'conversation',
    });
    await waitFor(() =>
      expect(screen.getByTestId('rag-conversation-input').props.value).toBe(''),
    );
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      '후속 질문',
    );
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await waitFor(() => expect(send).toHaveBeenCalledTimes(3));
    expect(send.mock.calls[2]?.[4]).toMatchObject({ intent: 'conversation' });
  },
);
