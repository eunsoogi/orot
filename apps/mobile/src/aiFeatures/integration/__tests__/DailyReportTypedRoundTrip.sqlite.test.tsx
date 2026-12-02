import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import {
  createRecordRepository,
  createManualHistoryRepository,
} from '@orot/storage';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { createAiFeatureServices } from '../featureServices';
import { apple, localData, selectionStore } from '../featureServiceFixtures';
import { openDailyReportDatabase } from '../openDailyReportDatabase';

import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { dailyConversationReportHeadings } from '../../../ragConversation/dailyConversationReportTemplate';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import {
  providerSuccess,
  type LanguageModelExecutionOptions,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { AiFeatureLocalData } from '../localData';
import { conversationExecutionNative } from '../../../ragConversation/conversationExecutionNative';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../openDailyReportDatabase');
jest.mock('../../../ragConversation/conversationExecutionNative');
jest.mock('../conversationNativeSelectionWitness', () => ({
  captureNativeConversationSelectionWitness: () => () => () => true,
}));

function held() {
  let release!: () => void;
  const done = new Promise<void>(resolve => {
    release = resolve;
  });
  return { done, release };
}

test('typed Daily request renders its report and preserves it after durable reopen', async () => {
  const lookup = held();
  const completion = held();
  const milestones: { stage: string; elapsed: number }[] = [];
  const started = performance.now();
  const mark = (stage: string) =>
    milestones.push({ stage, elapsed: performance.now() - started });
  const stages = () => milestones.map(item => item.stage);
  let acknowledge: (() => void) | undefined;
  const generate = jest.fn(
    async (
      request: LanguageModelRequest,
      options?: LanguageModelExecutionOptions,
    ) => {
      if (
        request.tools?.some(
          tool => tool.name === 'propose_conversation_template',
        )
      )
        return providerSuccess({
          text: '',
          toolCalls: [
            {
              id: 'proposal',
              name: 'propose_conversation_template',
              arguments: { intent: 'daily-report' },
            },
          ],
          finishReason: 'tool_calls' as const,
        });
      const message = request.messages.find(item => item.role === 'user');
      let facts: unknown;
      try {
        if (message?.role === 'user' && typeof message.content === 'string')
          facts = JSON.parse(message.content).facts;
      } catch {
        /* The optional opening is plain text. */
      }
      if (!Array.isArray(facts))
        return providerSuccess({
          text: '',
          toolCalls: [],
          finishReason: 'complete' as const,
        });
      mark('provider-dispatch');
      acknowledge = options?.onResponseStarted;
      await completion.done;
      mark('final-output');
      return providerSuccess({
        text: '{"indexes":[0]}',
        toolCalls: [],
        finishReason: 'complete' as const,
      });
    },
  );
  const provider = { ...apple.provider, generate, stream: undefined };
  const consent = { authorize: jest.fn(async () => 'authorized' as const) };
  const feature = await createMountedShortcutRoundTrip(async database => {
    const repository = createRecordRepository(database);
    const now = new Date(Date.now() - 1000).toISOString();
    if (!(await repository.get('health_observation', reportObservation.id)))
      await repository.put('health_observation', {
        ...reportObservation,
        effectiveAt: now,
        recordedAt: now,
        ingestedAt: now,
      });
    jest.mocked(openDailyReportDatabase).mockResolvedValue(database);
    const selection = { providerId: provider.id, modelId: apple.modelId };
    const data: AiFeatureLocalData = {
      ...localData([]).data,
      repository: {
        ...localData([]).data.repository,
        readRecord: repository.get.bind(repository),
      },
      manualHistory: createManualHistoryRepository(database),
      openConversationArtifactStorage: async () =>
        createConversationArtifactStorage(database),
      summaryArtifactDiscovery: async registry =>
        createSummaryArtifactDiscovery({
          database,
          storage: createSymptomSummaryStorage(database),
          registry,
          data,
        }),
    };
    const dependencies = {
      selectedAi: {
        selectionStore: selectionStore(selection),
        loadAppleOption: async () => ({ ...apple, provider }),
      },
      loadLocalData: async () => data,
    };
    return {
      services: createAiFeatureServices(consent, dependencies),
      dependencies,
      consent,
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

    const database = feature.database();
    jest.mocked(openDailyReportDatabase).mockImplementationOnce(async () => {
      mark('lookup-entered');
      await lookup.done;
      mark('lookup-unblocked');
      return database;
    });
    mark('tap');
    await fireEvent.changeText(
      screen.getByTestId('rag-conversation-input'),
      '오늘 일일 보고서를 만들어 줘',
    );
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(stages()).toEqual(['tap', 'lookup-entered']));
    const outgoing = () => screen.getByTestId('conversation-message-receipt');
    expect(outgoing()).toHaveTextContent(/전송 중/);
    expect(
      generate.mock.calls.filter(([request]) =>
        request.tools?.some(
          tool => tool.name === 'propose_conversation_template',
        ),
      ),
    ).toHaveLength(1);

    await act(async () => lookup.release());
    await waitFor(() => expect(acknowledge).toBeDefined());
    expect(stages()).toEqual([
      'tap',
      'lookup-entered',
      'lookup-unblocked',
      'provider-dispatch',
    ]);
    expect(outgoing()).toHaveTextContent(/전송 중/);
    expect(outgoing()).not.toHaveTextContent(/읽음/);

    await act(async () => {
      mark('verified-response-start');
      acknowledge!();
    });
    await waitFor(() => expect(outgoing()).toHaveTextContent(/읽음/));
    mark('mounted-read');
    const heading = '오늘의 핵심';
    expect(screen.queryByText(heading)).toBeNull();
    expect(stages()).not.toContain('final-output');
    await act(async () => completion.release());

    expect(await screen.findByText(heading)).toBeVisible();
    expect(screen.queryByText('오늘 기록의 흐름')).toBeNull();

    await waitFor(async () =>
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      ),
    );

    const expectedHeadings = dailyConversationReportHeadings().filter(label =>
      screen.queryByText(label),
    );
    expect(expectedHeadings.length).toBeGreaterThan(0);
    const observation = /심박수: 72 회\/분 · 시각: .+ · 출처: .+/;
    const quiet = '확인한 기록에서 눈여겨볼 변화나 예외는 찾지 못했어요.';
    expect(screen.getByText(observation)).toBeVisible();
    expect(screen.queryByText(quiet)).toBeNull();
    const attempts = generate.mock.calls.length;
    expect(attempts).toBeGreaterThan(0);
    expect(await feature.storage().listCompletionIdentities()).toHaveLength(1);
    await feature.reopen();
    expect(await screen.findByText(heading)).toBeVisible();
    expect(screen.getByText(observation)).toBeVisible();
    expect(screen.queryByText(quiet)).toBeNull();
    for (const label of expectedHeadings)
      expect(screen.getByText(label)).toBeVisible();
    expect(generate).toHaveBeenCalledTimes(attempts);
    expect(stages()).toEqual([
      'tap',
      'lookup-entered',
      'lookup-unblocked',
      'provider-dispatch',
      'verified-response-start',
      'mounted-read',
      'final-output',
    ]);
    expect(
      milestones.every(
        (item, index) =>
          index === 0 || item.elapsed >= milestones[index - 1]!.elapsed,
      ),
    ).toBe(true);
  } finally {
    lookup.release();
    completion.release();
    await feature.close();
  }
});
