import { mockKeychain } from '../apiKey/testSupport/mockApiKeychain';
import { featureResponsesProcessingOptions } from '../testSupport/featurePhotoProcessingOptions';
import { providerProcessingLocation } from '@orot/model-runtime';
import type { AppleAvailabilityStatus } from '@orot/provider-apple';
import { calendarDecisionsModel } from '@orot/provider-openai';
import { readySelection } from '../../aiFeatures/integration/selectedAiProviderResolution';
import { createCalendarDecisionsOption } from '../calendarDecisions/calendarDecisionsAdapter';
import { unavailablePrivateCloudComputeVoiceOption } from '../selection/unavailablePrivateCloudComputeVoiceOption';
import { VoiceSettingsUnavailablePccOption } from '../../voiceSettings/VoiceSettingsUnavailablePccOption';
import {
  appleFoundationModelsProvider,
  applePrivateCloudComputeProvider,
} from '../apple';
import { apiKeyCredentialStore } from '../apiKey/apiKeyCredentialStore';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
  syntheticGeminiCatalogModel,
} from '../apiKey/testSupport/syntheticApiHttp';
import { apiKeyProviders } from '../apiKey/apiKeyProviderRegistry';
import {
  loadApiKeyCatalogOptions,
  loadApiKeySelectionOptions,
  savedApiKeySelectionOption,
} from '../apiKey/apiKeySelectionOptions';
import {
  createChatGPTSelectionOptions,
  loadAppleSelectionOption,
} from '../selection/options';
import { loadPrivateCloudComputeOption } from '../selection/privateCloudCompute';
import type { ProviderSelectionOption } from '../selection/types';

const appleStatuses = Object.keys({
  available: true,
  disabled: true,
  modelNotReady: true,
  unavailable: true,
  unsupportedDevice: true,
  unsupportedLanguage: true,
  unsupportedOS: true,
  entitlementRequired: true,
  quotaExceeded: true,
} satisfies Record<AppleAvailabilityStatus, true>) as AppleAvailabilityStatus[];

async function everySelectableOption(): Promise<ProviderSelectionOption[]> {
  const options: ProviderSelectionOption[] = [];
  const local = jest.spyOn(appleFoundationModelsProvider, 'getAvailability');
  const pcc = jest.spyOn(applePrivateCloudComputeProvider, 'getAvailability');
  for (const status of appleStatuses) {
    local.mockResolvedValue({ status });
    pcc.mockResolvedValue({ status });
    options.push(
      await loadAppleSelectionOption(),
      await loadPrivateCloudComputeOption(),
    );
  }
  local.mockRejectedValue(new Error('synthetic availability failure'));
  pcc.mockRejectedValue(new Error('synthetic availability failure'));
  options.push(
    await loadAppleSelectionOption(),
    await loadPrivateCloudComputeOption(),
  );
  const models = ['alpha', 'beta'].map(slug => ({ slug, displayName: slug }));
  for (const account of ['client-a', 'client-b'])
    options.push(...createChatGPTSelectionOptions(account, models));
  const catalogs = {
    'anthropic-api': { data: [syntheticAnthropicModel('claude-synthetic')] },
    'gemini-api': { models: [syntheticGeminiCatalogModel()] },
  };
  for (const descriptor of apiKeyProviders) {
    await apiKeyCredentialStore(descriptor).saveKey('synthetic-key');
    const http = syntheticApiHttp({
      status: 200,
      json: catalogs[descriptor.id],
    });
    const fresh = await loadApiKeyCatalogOptions(descriptor, {
      explicitRefreshProvider: descriptor.id,
      transport: http.transport,
    });
    expect(fresh.state).toEqual({ status: 'ready' });
    expect(http.requests.map(request => request.method)).toEqual(['GET']);
  }
  const reopen = syntheticApiHttp();
  const loaded = await loadApiKeySelectionOptions({
    transport: reopen.transport,
  });
  expect(reopen.requests).toHaveLength(0);
  expect(new Set(loaded.options.map(option => option.provider.id))).toEqual(
    new Set(apiKeyProviders.map(descriptor => descriptor.id)),
  );
  options.push(...loaded.options);
  for (const descriptor of apiKeyProviders)
    for (const states of [
      undefined,
      { [descriptor.id]: { status: 'failed', kind: 'offline' } },
    ])
      options.push(
        savedApiKeySelectionOption(
          { providerId: descriptor.id, modelId: 'synthetic-model' },
          states as never,
        )!,
      );
  options.push(
    createCalendarDecisionsOption(calendarDecisionsModel, 0),
    createCalendarDecisionsOption('unlisted-model', -1),
    VoiceSettingsUnavailablePccOption().props.option as ProviderSelectionOption,
    unavailablePrivateCloudComputeVoiceOption(),
  );
  options.push(...(await featureResponsesProcessingOptions()));
  return options;
}

afterEach(() => {
  mockKeychain.items.clear();
  jest.restoreAllMocks();
});

it('matches each selectable option to its adapter processing location', async () => {
  const options = await everySelectableOption();
  let ready = 0;
  for (const option of options) {
    const location = providerProcessingLocation(option.provider.capabilities);
    expect(option.privacyBoundary).toBe(
      location === 'remote' ? 'selected-context-remote' : 'on-device',
    );
    const resolved = readySelection(
      { providerId: option.provider.id, modelId: option.modelId },
      [option],
    );
    if (resolved.status === 'ready') {
      ready += 1;
      expect(resolved.remoteProcessing).toBe(location === 'remote');
    }
  }
  expect(ready).toBeGreaterThan(0);
});
