import { apiKeyCredentialStore } from '../../apiKey/apiKeyCredentialStore';
import type { ApiKeyProviderDescriptor } from '../../apiKey/apiKeyProviderTypes';
import { loadApiKeyCatalogOptions } from '../../apiKey/apiKeySelectionOptions';
import {
  syntheticAnthropicKey,
  syntheticAnthropicModel,
  syntheticApiHttp,
} from '../../apiKey/testSupport/syntheticApiHttp';

type ConsentFixture = {
  readonly selection: { readonly modelId: string };
  setEpoch(epoch: string): void;
};

/** Reproduce Settings' real model admission with a catalog-only transport. */
export async function verifiedAnthropicSettingsCatalog(
  fixture: ConsentFixture,
  descriptor: ApiKeyProviderDescriptor,
  displayName: string,
) {
  if (descriptor.id !== 'anthropic-api')
    throw new Error('Expected the synthetic Anthropic Settings account');
  const credentials = apiKeyCredentialStore(descriptor);
  await credentials.saveKey(syntheticAnthropicKey);
  const credential = await credentials.consentCredential();
  if (!credential)
    throw new Error('Synthetic catalog owner is unavailable');
  // Attach the exact matching owner before attestation and grant issuance.
  fixture.setEpoch(credential.epoch);
  const { modelId } = fixture.selection;
  const catalog = syntheticApiHttp({
    status: 200,
    json: {
      has_more: false,
      data: [
        syntheticAnthropicModel(modelId, {
          display_name: displayName,
          capabilities: { image_input: { supported: true } },
        }),
      ],
    },
  });
  const options = { transport: catalog.transport };
  const [option] = (
    await loadApiKeyCatalogOptions(descriptor, {
      ...options,
      explicitRefreshProvider: descriptor.id,
    })
  ).options;
  if (!option || option.modelId !== modelId)
    throw new Error('The synthetic model is not in its account catalog');
  return {
    option,
    requests: catalog.requests,
    async reopen() {
      const [cached] = (
        await loadApiKeyCatalogOptions(descriptor, options)
      ).options;
      return cached;
    },
  };
}
