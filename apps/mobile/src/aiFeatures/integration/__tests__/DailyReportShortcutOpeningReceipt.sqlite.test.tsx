import { NativeModules } from 'react-native';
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
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';
import { createSummaryArtifactDiscovery } from '../summaryArtifactDiscovery';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import {
  providerSuccess,
  type LanguageModelExecutionOptions,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import type { AiFeatureLocalData } from '../localData';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../openDailyReportDatabase');

function held() {
  let release!: () => void;
  const done = new Promise<void>(resolve => {
    release = resolve;
  });
  return { done, release };
}

const openingText = '오늘의 보고서를 함께 살펴볼게요.';
const result = (text: string) =>
  providerSuccess({
    text,
    toolCalls: [],
    finishReason: 'complete' as const,
  });

function messageText(message: unknown) {
  if (
    message &&
    typeof message === 'object' &&
    'content' in message &&
    typeof message.content === 'string'
  )
    return message.content;
  return undefined;
}

test.each(['opening', 'report'] as const)(
  'live Daily can show Read from the %s receipt before either output is visible',
  async first => {
    const opening = held();
    const review = held();
    const report = held();
    const receipts: Partial<Record<'opening' | 'report', () => void>> = {};
    const reviewed = jest.fn();
    const generate = jest.fn(
      async (
        request: LanguageModelRequest,
        options?: LanguageModelExecutionOptions,
      ) => {
        const system = messageText(
          request.messages.find(item => item.role === 'system'),
        );
        if (typeof system === 'string') {
          if (
            system.startsWith('Write one brief natural Korean opening reply')
          ) {
            receipts.opening = options?.onResponseStarted;
            await opening.done;
            return result(openingText);
          }
          if (system.includes('If uncertain return DENY.')) {
            reviewed();
            await review.done;
            return result('ALLOW');
          }
        }
        const user = messageText(
          request.messages.find(item => item.role === 'user'),
        );
        if (typeof user !== 'string' || !Array.isArray(JSON.parse(user).facts))
          throw Error('Unrecognized synthetic provider route.');
        receipts.report = options?.onResponseStarted;
        await report.done;
        return result('{"indexes":[0]}');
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

    const previous = NativeModules.OrotProviderDiagnostics;
    const diagnostic = jest.fn();
    NativeModules.OrotProviderDiagnostics = {
      enabled: true,
      report: diagnostic,
    };
    const readMarker = () =>
      diagnostic.mock.calls.filter(
        ([diagnosticFeature, stage]) =>
          diagnosticFeature === 'daily_report' &&
          stage === 'conversation_receipt_response_started',
      );
    try {
      await feature.mount();
      await fireEvent.press(screen.getByTestId('daily-report-request'));
      const receipt = () => screen.getByTestId('conversation-message-receipt');
      const noOutput = () => {
        expect(screen.queryByText(openingText)).toBeNull();
        expect(screen.queryByText('오늘의 핵심')).toBeNull();
      };
      await waitFor(() => {
        expect(receipts.opening).toBeDefined();
        expect(receipts.report).toBeDefined();
      });
      expect(receipt()).not.toHaveTextContent(/읽음/);
      expect(readMarker()).toEqual([]);
      noOutput();

      // The other provider request has not acknowledged or produced output.
      await act(async () => receipts[first]!());
      await waitFor(() => expect(receipt()).toHaveTextContent(/읽음/));
      expect(readMarker()).toEqual([
        ['daily_report', 'conversation_receipt_response_started', 'completed'],
      ]);
      noOutput();
      expect(reviewed).not.toHaveBeenCalled();

      await act(async () => opening.release());
      await waitFor(() => expect(reviewed).toHaveBeenCalledTimes(1));
      noOutput();
      await act(async () => review.release());
      expect(await screen.findByText(openingText)).toBeVisible();
      expect(screen.queryByText('오늘의 핵심')).toBeNull();

      await act(async () => report.release());
      expect(await screen.findByText('오늘의 핵심')).toBeVisible();
      expect(generate).toHaveBeenCalledTimes(3);
      expect(readMarker()).toHaveLength(1);
    } finally {
      opening.release();
      review.release();
      report.release();
      await feature.close();
      NativeModules.OrotProviderDiagnostics = previous;
    }
  },
);
