import type { LanguageModelProvider } from '@orot/model-runtime';
import { selectedOption } from './workflowFixtures';

/** Run options for the app's own on-device model: its SDK admits a request, so
 * the app's size estimate refuses nothing. */
export function onDeviceReport(provider: LanguageModelProvider) {
  const local: LanguageModelProvider =
    provider.capabilities.processing === 'on-device'
      ? provider
      : {
          ...provider,
          capabilities: { ...provider.capabilities, processing: 'on-device' },
        };
  const { selection, option } = selectedOption(local, 'on-device');
  return {
    selection,
    providerOptions: [option],
    nativeReportContext: {
      route: 'on-device',
      capabilities: local.capabilities,
      providerId: local.id,
      modelId: option.modelId,
    },
  } as const;
}
