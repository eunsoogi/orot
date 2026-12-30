import type { LanguageModelCapabilities } from '@orot/model-runtime';
import { unsupportedApiKeyFeatures } from '../apiKeyFeatureSupport';
import { apiKeyProviders } from '../apiKeyProviderRegistry';

const textOnly: LanguageModelCapabilities = {
  inputTypes: ['text'],
  streaming: false,
  structuredOutput: true,
  toolCalling: true,
};

describe('derived API-key feature support', () => {
  it.each(apiKeyProviders.map(descriptor => [descriptor.id, descriptor]))(
    '%s lists only the features its capabilities cannot serve',
    (_id, descriptor) => {
      expect(descriptor.capabilities.streaming).toBe(true);
      expect(descriptor.unsupportedFeatures).toEqual([
        'voice',
        ...(descriptor.wire.search ? [] : ['publicWebSearch']),
      ]);
      expect(descriptor.unsupportedFeatures).toEqual(
        unsupportedApiKeyFeatures(descriptor.capabilities, descriptor.wire),
      );
    },
  );

  it('drops a feature once the capability exists', () => {
    expect(
      unsupportedApiKeyFeatures({
        ...textOnly,
        streaming: true,
        inputTypes: ['text', 'image'],
      }),
    ).toEqual(['voice', 'publicWebSearch']);
    expect(
      unsupportedApiKeyFeatures({ ...textOnly, structuredOutput: false }),
    ).toContain('calendarClassification');
  });
});
