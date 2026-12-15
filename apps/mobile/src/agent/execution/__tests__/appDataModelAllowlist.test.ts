import { providerProcessingLocation } from '@orot/model-runtime';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { createCalendarDecisionsOption } from '../../../calendarModelSettings/decisionsProvider';
import { calendarDecisionsModel } from '@orot/provider-openai';
import { readySelection } from '../../../aiFeatures/integration/selectedAiProviderResolution';
import { savedApiKeySelectionOption } from '../../../providers/apiKey/apiKeySelectionOptions';
import {
  APPLE_FOUNDATION_MODEL_SELECTION_ID,
  createAppleSelectionOption,
  createChatGPTSelectionOptions,
} from '../../../providers/selection/options';
import { loadPrivateCloudComputeOption } from '../../../providers/selection/privateCloudCompute';
import type { ProviderSelectionOption } from '../../../providers/selection/types';
import { testOnDeviceProvider } from '../../../providers/testSupport/testOnDeviceProvider';
import {
  isOnDeviceAppDataInstance,
  isOnDeviceAppDataProvider,
  isOnDeviceAppDataSelection,
  isRemoteAnswerMemoryProvider,
} from '../appDataModelAllowlist';
import { appleFoundationModelsProvider } from '../../../providers/apple';

async function existingOptions(): Promise<readonly ProviderSelectionOption[]> {
  const apiKey = ['anthropic-api', 'gemini-api'].map(providerId =>
    savedApiKeySelectionOption(
      { providerId, modelId: 'synthetic-model' },
      undefined,
    ),
  );
  return [
    createAppleSelectionOption('available'),
    await loadPrivateCloudComputeOption(),
    ...createChatGPTSelectionOptions('synthetic-client', [
      { slug: 'synthetic-plan-model', displayName: 'Synthetic plan model' },
    ]),
    ...apiKey.filter(option => option !== undefined),
    createCalendarDecisionsOption(calendarDecisionsModel, 0),
  ];
}

describe('declared processing location', () => {
  it('matches the remote processing value the selection already computes', async () => {
    const options = await existingOptions();
    expect(options.map(option => option.provider.id)).toEqual([
      APPLE_PROVIDER_ID,
      APPLE_PCC_PROVIDER_ID,
      'chatgpt-plan:synthetic-client:synthetic-plan-model',
      'anthropic-api',
      'gemini-api',
      'openai-api-decisions',
    ]);
    for (const option of options) {
      const remoteProcessing =
        option.privacyBoundary === 'selected-context-remote';
      expect(providerProcessingLocation(option.provider.capabilities)).toBe(
        remoteProcessing ? 'remote' : 'on-device',
      );
    }
    const apple = readySelection(
      {
        providerId: APPLE_PROVIDER_ID,
        modelId: APPLE_FOUNDATION_MODEL_SELECTION_ID,
      },
      [createAppleSelectionOption('available')],
    );
    expect(apple).toMatchObject({ status: 'ready', remoteProcessing: false });
  });

  it('treats an adapter without a declaration as remote', () => {
    expect(providerProcessingLocation({})).toBe('remote');
    expect(providerProcessingLocation({ processing: 'on-device' })).toBe(
      'on-device',
    );
  });
});

describe('app-data model allowlist', () => {
  it('admits only the planned on-device provider, not a declared one', () => {
    const declared = testOnDeviceProvider();
    expect(providerProcessingLocation(declared.capabilities)).toBe('on-device');
    expect(isOnDeviceAppDataProvider(APPLE_PROVIDER_ID)).toBe(true);
    for (const id of [
      declared.id,
      APPLE_PCC_PROVIDER_ID,
      'chatgpt-plan:synthetic-client:synthetic-plan-model',
      'anthropic-api',
      'gemini-api',
      undefined,
    ])
      expect(isOnDeviceAppDataProvider(id)).toBe(false);
    expect(
      isOnDeviceAppDataSelection({
        provider: declared,
        remoteProcessing: false,
      }),
    ).toBe(false);
    expect(
      isOnDeviceAppDataSelection({
        provider: appleFoundationModelsProvider,
        remoteProcessing: true,
      }),
    ).toBe(false);
    expect(
      isOnDeviceAppDataSelection({
        provider: appleFoundationModelsProvider,
        remoteProcessing: false,
      }),
    ).toBe(true);
  });

  it('requires the app instance for the local Daily document', () => {
    expect(isOnDeviceAppDataInstance(appleFoundationModelsProvider)).toBe(true);
    expect(
      isOnDeviceAppDataInstance(
        Object.create(
          appleFoundationModelsProvider,
        ) as typeof appleFoundationModelsProvider,
      ),
    ).toBe(false);
    expect(isOnDeviceAppDataInstance(testOnDeviceProvider())).toBe(false);
  });

  it('keeps remote answer memory to the ChatGPT plan owner', () => {
    expect(
      isRemoteAnswerMemoryProvider('chatgpt-plan:synthetic-client:model'),
    ).toBe(true);
    for (const id of ['anthropic-api', 'gemini-api', APPLE_PCC_PROVIDER_ID])
      expect(isRemoteAnswerMemoryProvider(id)).toBe(false);
  });
});
