import { providerProcessingLocation } from '@orot/model-runtime';
import { APPLE_PCC_PROVIDER_ID, APPLE_PROVIDER_ID } from '@orot/provider-apple';
import { testOnDeviceProvider } from '../../../providers/testSupport/testOnDeviceProvider';
import {
  isOnDeviceAppDataInstance,
  isOnDeviceAppDataProvider,
  isOnDeviceAppDataSelection,
  isRemoteAnswerMemoryProvider,
} from '../appDataModelAllowlist';
import { appleFoundationModelsProvider } from '../../../providers/apple';

describe('declared processing location', () => {
  // Every selectable option is checked in optionProcessingLocation.test.ts.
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
