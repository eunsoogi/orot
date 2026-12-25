import '../../../../test-support/mocks/safeArea';
import { AppleFoundationModelsProvider } from '@orot/provider-apple';
import * as appleContext from '../../../providers/reportNativeContext';
import { serializeAppleRequest } from '../../../providers/apple/serializeRequest';
import { getRagConversationFailureCopy } from '../../../ragConversation/copy';
import { stockConversationTemplateTransport } from '../testSupport/stockConversationTemplateTransport';
import { fireEvent, screen } from '@testing-library/react-native';
import {
  providerSuccess,
  type LanguageModelRequest,
} from '@orot/model-runtime';
import { createRecordRepository } from '@orot/storage';
import { createMountedShortcutRoundTrip } from '../testSupport/mountedShortcutRoundTrip';
import { syntheticPossibilityReportWorkflow } from '../testSupport/possibilityReportWorkflow';
import { createAiFeatureServices } from '../featureServices';
import {
  apple,
  localData,
  selectionStore,
} from '../testSupport/featureServiceFixtures';
import { reportObservation } from '../testSupport/dailyReportFailureStageFixtures';
import { createHealthContextReader } from '../../../healthEvidence/healthContext/reader';
import { createSymptomSummaryStorage } from '../../../storage/symptomSummaryStorage';
import { answer } from '../../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { possibilityReportTemplate } from '../../../ragConversation/conversationReportTemplate';
import { createConversationArtifactStorage } from '../../../storage/conversationArtifactStorage';

test.each(['local', 'pcc-denied'] as const)(
  'real Possibilities shortcut uses exact chosen Apple route: %s',
  async scenario => {
    const fixture = syntheticPossibilityReportWorkflow();
    const generate = jest.fn(async (request: LanguageModelRequest) =>
      providerSuccess(fixture.workflow(request)),
    );
    const pcc = scenario === 'pcc-denied';
    const remoteTransport = pcc
      ? stockConversationTemplateTransport(
          'pcc',
          () => 'ordinary',
          () => {
            throw new Error('The denied PCC request reached the model.');
          },
        )
      : undefined;
    const validRequests: ReturnType<typeof serializeAppleRequest>[] = [];
    const complete = async (request: LanguageModelRequest) => {
      validRequests.push(serializeAppleRequest(request));
      const result = await generate(request);
      if (!result.ok) throw new Error('Synthetic adapter failure');
      return result.value;
    };
    const provider = new AppleFoundationModelsProvider(
      {
        getAvailability: async () => ({ status: 'available' }),
        generate: complete,
        async *stream(request) {
          yield { type: 'completed', response: await complete(request) };
        },
        cancel: jest.fn(),
      },
      'on-device',
    );
    // The app lets the Apple SDK decide what fits only for its own instance.
    if (!pcc)
      jest.spyOn(appleContext, 'reportNativeContext').mockReturnValue({
        capabilities: provider.capabilities,
        providerId: provider.id,
        modelId: apple.modelId,
        route: 'on-device',
      });
    const consent = {
      authorize: jest.fn(async () => 'renewal_required' as const),
    };
    const feature = await createMountedShortcutRoundTrip(async database => {
      const repository = createRecordRepository(database);
      const at = '2026-10-02T10:00:00Z';
      if (!(await repository.get('health_observation', reportObservation.id)))
        await repository.put('health_observation', {
          ...reportObservation,
          effectiveAt: at,
          recordedAt: at,
          ingestedAt: at,
        });
      const selection = {
        providerId: provider.id,
        modelId: apple.modelId,
      };
      const dependencies = {
        ...(pcc
          ? {}
          : {
              selectedAi: {
                selectionStore: selectionStore(selection),
                loadAppleOption: async () => ({ ...apple, provider }),
              },
            }),
        loadLocalData: async () => ({
          ...localData([]).data,
          readHealthContext: createHealthContextReader(database),
          openConversationArtifactStorage: async () =>
            createConversationArtifactStorage(database),
        }),
        summaryStorage: async () => createSymptomSummaryStorage(database),
        externalQueryConsent: { authorize: async () => 'denied' as const },
      };
      return {
        services: createAiFeatureServices(consent, dependencies),
        dependencies,
        consent,
      };
    });
    try {
      await feature.mount();
      await fireEvent.press(
        screen.getByTestId('conversation-open-possibilities'),
      );
      if (pcc) {
        expect(
          await screen.findByText(
            getRagConversationFailureCopy('consent_required'),
          ),
        ).toBeVisible();
        expect(consent.authorize).toHaveBeenCalled();
        expect(remoteTransport?.calls()).toBe(0);
        expect(validRequests).toEqual([]);
        expect(await feature.storage().listCompletionIdentities()).toEqual([]);
        return;
      }
      const title = '질병 가능성';
      expect(await screen.findByText(title)).toBeVisible();
      for (const body of Object.values(answer))
        expect(screen.getByText(body, { exact: false })).toBeVisible();
      expect(fixture.finals()).toBe(1);
      expect(
        validRequests.some(r => r.toolNames.includes('local-health-context')),
      ).toBe(true);
      expect(consent.authorize).not.toHaveBeenCalled();
      const attempts = generate.mock.calls.length;
      expect(await feature.storage().listCompletionIdentities()).toHaveLength(
        1,
      );
      const [completion] = await feature.storage().listCompletionIdentities();
      expect(
        (await feature.storage().read(completion!.messageId))?.answer,
      ).toContain('# ' + possibilityReportTemplate().title);
      await feature.reopen();
      expect(await screen.findByText(title)).toBeVisible();
      for (const body of Object.values(answer))
        expect(screen.getByText(body, { exact: false })).toBeVisible();
      expect(generate).toHaveBeenCalledTimes(attempts);
    } finally {
      await feature.close();
      jest.restoreAllMocks();
    }
  },
);
