import { loadReportApiKeyOption } from '../../../providers/apiKey/reportApiKeySelection';
import { syntheticAnthropicModel } from '../../../providers/apiKey/testSupport/syntheticApiHttp';
import type { ApiHttpRequest } from '../../../providers/apiKey/apiKeyProviderTypes';

/** Actual selected-model metadata owner over an isolated synthetic GET. */
export const syntheticConversationMetadata =
  (requests: ApiHttpRequest[]): typeof loadReportApiKeyOption =>
  (descriptor, selected, options) =>
    loadReportApiKeyOption(descriptor, selected, {
      ...options,
      transport: async request => {
        requests.push(request);
        expect(request.method).toBe('GET');
        return {
          status: 200,
          json: syntheticAnthropicModel(selected.modelId, {
            max_tokens: 23_456,
            max_input_tokens: 24_500,
          }),
        };
      },
    });
