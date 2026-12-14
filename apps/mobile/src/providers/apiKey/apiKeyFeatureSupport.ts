import type { LanguageModelCapabilities } from '@orot/model-runtime';
import type {
  ApiKeyWireFormat,
  ApiKeyUnsupportedFeature,
} from './apiKeyProviderTypes';

/** Display order of the settings card's unsupported line. */
const featureOrder: readonly ApiKeyUnsupportedFeature[] = [
  'streaming',
  'imageInput',
  'voice',
  'calendarClassification',
  'publicWebSearch',
];

/** Derives a vendor's unsupported app features from the capabilities its shared
 * provider actually declares, so the card, Calendar routing and consent catalog
 * cannot drift from the implementation. Each feature PR turns a line off by adding
 * the capability or port; nothing here names a vendor. */
export function unsupportedApiKeyFeatures(
  capabilities: LanguageModelCapabilities,
  wire?: ApiKeyWireFormat,
): readonly ApiKeyUnsupportedFeature[] {
  const text = capabilities.inputTypes.includes('text');
  const supported: Record<ApiKeyUnsupportedFeature, boolean> = {
    streaming: capabilities.streaming,
    imageInput:
      !!wire?.photoRequest || capabilities.inputTypes.includes('image'),
    // No API-key connection offers a voice session; voice is out of #3347 scope.
    voice: false,
    // Calendar classification sends event title and time and needs a schema-bound
    // answer that the shared provider validates locally.
    calendarClassification: text && capabilities.structuredOutput,
    // The card describes vendor support. Each catalog model opts in separately.
    publicWebSearch: !!wire?.search,
  };
  return featureOrder.filter(feature => !supported[feature]);
}
