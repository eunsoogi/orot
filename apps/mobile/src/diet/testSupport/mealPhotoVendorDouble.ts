import { setGenericPassword } from '../../storage/deviceKeychain';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import { loadApiKeyCatalogOptions } from '../../providers/apiKey/apiKeySelectionOptions';
import {
  syntheticAnthropicModel,
  syntheticApiHttp,
  syntheticGeminiCatalogModel,
} from '../../providers/apiKey/testSupport/syntheticApiHttp';

const vendors = {
  'anthropic-api': {
    model: 'claude-meal-fixture',
    title: 'Claude Meal',
    catalog: () => ({
      has_more: false,
      data: [
        syntheticAnthropicModel('claude-meal-fixture', {
          display_name: 'Claude Meal',
          max_input_tokens: 64_000,
          max_tokens: 23_456,
          capabilities: { image_input: { supported: true } },
        }),
      ],
    }),
    reply: (text: string) => ({
      type: 'message',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text }],
    }),
  },
  'gemini-api': {
    model: 'gemini-4-hydrogen',
    title: 'Gemini Meal',
    catalog: () => ({
      models: [syntheticGeminiCatalogModel({ displayName: 'Gemini Meal' })],
    }),
    reply: (text: string) => ({
      candidates: [{ finishReason: 'STOP', content: { parts: [{ text }] } }],
    }),
  },
} as const;
export type MealPhotoVendor = keyof typeof vendors;
export const mealPhotoVendors = Object.keys(vendors) as MealPhotoVendor[];

/** The vendors' HTTP and key storage as doubles; every photo they receive is recorded. */
export function mealPhotoVendorDouble() {
  /** Photos of every request that reached a vendor. */
  const requests: string[][] = [];
  /** The vendor of each request, in the same order. */
  const receivers: MealPhotoVendor[] = [];
  const network = jest
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (url, init) => {
      const receiver = String(url).includes('anthropic')
        ? 'anthropic-api'
        : 'gemini-api';
      receivers.push(receiver);
      const body = String(init?.body ?? '');
      const photos = [...body.matchAll(/"data":\s*"([^"]+)"/g)].map(
        match => match[1]!,
      );
      requests.push(photos);
      const text = body.includes('decisions')
        ? JSON.stringify({ decisions: photos.map(() => 'food') })
        : '김치찌개';
      return {
        status: 200,
        headers: new Headers(),
        json: async () => vendors[receiver].reply(text),
      } as unknown as Response;
    });

  /** Saves a synthetic key and returns the model its account catalog lists. */
  async function connect(vendor: MealPhotoVendor, epoch = 'a'.repeat(64)) {
    const descriptor = apiKeyProviderDescriptor(vendor)!;
    await setGenericPassword(
      'api-key-credential',
      JSON.stringify({ apiKey: `synthetic-${vendor}`, credentialEpoch: epoch }),
      { service: descriptor.keychainService },
    );
    const { options } = await loadApiKeyCatalogOptions(descriptor, {
      transport: syntheticApiHttp({
        status: 200,
        json: vendors[vendor].catalog(),
      }).transport,
      explicitRefreshProvider: vendor,
    });
    const option = options.find(row => row.modelId === vendors[vendor].model);
    if (!option) throw new Error('Synthetic model is not in its catalog');
    return option;
  }

  return { requests, receivers, connect, restore: () => network.mockRestore() };
}
