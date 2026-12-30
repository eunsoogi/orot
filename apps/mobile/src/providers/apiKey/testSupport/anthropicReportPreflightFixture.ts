import { resolveSelectedAiProvider } from '../../selection/resolveSelectedAiProvider';
import { providerSelectionStore } from '../../selection/keychainSelectionStore';
import { apiKeyCredentialStore } from '../apiKeyCredentialStore';
import { apiKeyProviderDescriptor } from '../apiKeyProviderRegistry';
import { loadReportApiKeyOption } from '../reportApiKeySelection';
import type { ApiHttpResponse, ApiHttpTransport } from '../apiKeyProviderTypes';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
} from './syntheticApiHttp';
const vendor = apiKeyProviderDescriptor('anthropic-api')!;
const credentials = apiKeyCredentialStore(vendor);
const selected = { providerId: vendor.id, modelId: 'claude-synthetic-alias' };
const other = { ...selected, modelId: 'claude-synthetic-other' };
const canonical = 'claude-synthetic-current-version';
const details = {
  status: 200,
  json: syntheticAnthropicModel(canonical, {
    max_input_tokens: 81_234,
    max_tokens: 12_345,
  }),
};
const exactDetails = {
  ...details,
  json: { ...details.json, id: selected.modelId },
};
const textReply = {
  status: 200,
  json: {
    type: 'message',
    stop_reason: 'end_turn',
    content: [{ type: 'text', text: 'Synthetic report body.' }],
  },
};
const endpoint = 'https://api.anthropic.com/v1/models/' + selected.modelId;

beforeEach(async () => {
  await credentials.saveKey(syntheticAnthropicKey);
  await providerSelectionStore.save(selected);
});

afterEach(async () => providerSelectionStore.clear());

function resolve(
  transport: ApiHttpTransport,
  signal?: AbortSignal,
  kind: 'report' | 'conversation-output' = 'report',
) {
  return resolveSelectedAiProvider(
    {
      loadReportApiKeyOption: (descriptor, choice, options) =>
        loadReportApiKeyOption(descriptor, choice, { ...options, transport }),
    },
    undefined,
    {
      kind,
      signal,
      ...(kind === 'conversation-output' && {
        basePurpose: 'conversation-text' as const,
      }),
    },
  );
}

const failureCases: [ApiHttpResponse | 'offline', string][] = [
  ['offline', 'provider_unavailable'],
  [{ status: 401, json: {} }, 'authentication_required'],
  [{ status: 403, json: {} }, 'credential_unavailable'],
  [{ status: 429, json: {} }, 'rate_limited'],
  [{ status: 404, json: {} }, 'provider_unavailable'],
  [{ ...exactDetails, status: 206 }, 'malformed_response'],
  [
    { ...exactDetails, json: { ...exactDetails.json, max_tokens: 0 } },
    'malformed_response',
  ],
  [
    { ...exactDetails, json: { ...exactDetails.json, max_tokens: '12345' } },
    'malformed_response',
  ],
  [
    { ...exactDetails, json: { ...exactDetails.json, lifecycle: 'retired' } },
    'provider_unavailable',
  ],
];

export {
  vendor,
  credentials,
  selected,
  other,
  canonical,
  details,
  exactDetails,
  textReply,
  endpoint,
  resolve,
  failureCases,
};
