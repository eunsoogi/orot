import {
  declaredPositiveReportMaximum,
  providerFailure,
  providerSuccess,
} from '@orot/model-runtime';
import type {
  ApiKeyCredentialStore,
  ApiKeyConsentCredential,
} from './apiKeyCredentialStore';
import type {
  ApiHttpTransport,
  ApiKeyProviderDescriptor,
} from './apiKeyProviderTypes';
import type { ApiKeyProviderOptions } from './apiKeyLanguageModelProvider';
import { loadAnthropicReportModel } from './anthropicReportModel';

const modelMetadataAdapters = new Map<string, typeof loadAnthropicReportModel>([
  ['anthropic-api', loadAnthropicReportModel],
]);

/** The same credential-bound model fact owner serves reports, ordinary replies and direct media.
 * A metadata lookup neither grants a modality nor chooses a model. */
export function selectedModelMetadataAdapter(providerId: string) {
  return modelMetadataAdapters.get(providerId);
}

export function supportsReportModelLookup(providerId: string | undefined) {
  return providerId !== undefined && modelMetadataAdapters.has(providerId);
}

/** The selected capability owners may recover a missing mandatory wire fact
 * without widening the original credential, model or modality authority. */
export function bindSelectedModelOutputMaximum(
  descriptor: ApiKeyProviderDescriptor,
  store: ApiKeyCredentialStore,
  credential: ApiKeyConsentCredential,
  modelId: string,
  transport?: ApiHttpTransport,
): ApiKeyProviderOptions['resolveDeclaredOutputMaximum'] {
  const load = selectedModelMetadataAdapter(descriptor.id);
  if (!load) return;
  return async (signal, routeCurrent) => {
    const current = () =>
      !signal?.aborted && routeCurrent() && credential.isCurrent();
    const proof = await load(descriptor, store, credential, modelId, {
      transport,
      signal,
      current,
      confirm: async () => current(),
      membershipOnly: false,
    });
    if ('errorCode' in proof)
      return providerFailure({
        code: proof.errorCode,
        retryable: false,
        message: 'The selected model output metadata is unavailable.',
      });
    if (!current() || !proof.isCurrent())
      return providerFailure({
        code: 'credential_unavailable',
        retryable: false,
        message: 'The selected model owner changed.',
      });
    const { reportOutputMaximum } = declaredPositiveReportMaximum(
      proof.model.id === modelId ? proof.model.reportOutputMaximum : undefined,
    );
    return reportOutputMaximum === undefined
      ? providerFailure({
          code: 'malformed_response',
          retryable: false,
          message: 'The selected model did not declare its output maximum.',
        })
      : providerSuccess(reportOutputMaximum);
  };
}
