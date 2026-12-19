import type { ProviderErrorCode } from '@orot/model-runtime';
import { apiKeyCredentialStore } from './apiKeyCredentialStore';
import {
  apiKeyOption,
  type ApiKeySelectionDependencies,
} from './apiKeySelectionOptions';
import type { ApiKeyProviderDescriptor } from './apiKeyProviderTypes';
import type {
  ProviderSelection,
  ProviderSelectionOption,
} from '../selection/types';
import { loadAnthropicReportModel } from './anthropicReportModel';
import { isSafeModelId } from './wireJson';

const reportModelMetadataAdapters = new Map<
  string,
  typeof loadAnthropicReportModel
>([['anthropic-api', loadAnthropicReportModel]]);

/** Feature routes ask for the registered read port without learning the
 * vendor identity. A metadata read is not membership or consent. */
export function supportsReportModelLookup(providerId: string | undefined) {
  return (
    providerId !== undefined && reportModelMetadataAdapters.has(providerId)
  );
}

type ReportSelectionDependencies = Pick<
  ApiKeySelectionDependencies,
  'storeFor' | 'transport' | 'signal'
> & {
  readonly current: () => boolean;
  readonly confirm: () => Promise<boolean>;
  readonly membershipOnly?: boolean;
};

/** Keep the provider bridge, credential epoch, and all original execution
 * gates. This function supplies missing catalogue facts, not authorization. */
export async function loadReportApiKeyOption(
  descriptor: ApiKeyProviderDescriptor,
  selection: ProviderSelection,
  dependencies: ReportSelectionDependencies,
): Promise<
  | {
      readonly option: ProviderSelectionOption;
      readonly isCurrent: () => boolean;
    }
  | { readonly errorCode: ProviderErrorCode }
> {
  const loadModel = reportModelMetadataAdapters.get(descriptor.id);
  if (
    !loadModel ||
    selection.providerId !== descriptor.id ||
    !isSafeModelId(selection.modelId)
  )
    return { errorCode: 'provider_unavailable' };
  const store = (dependencies.storeFor ?? apiKeyCredentialStore)(descriptor);
  const credential = await store.consentCredential();
  if (!credential || dependencies.signal?.aborted || !dependencies.current())
    return { errorCode: 'credential_unavailable' };
  const proof = await loadModel(
    descriptor,
    store,
    credential,
    selection.modelId,
    { ...dependencies, membershipOnly: dependencies.membershipOnly ?? false },
  );
  if ('errorCode' in proof) return proof;
  const current = () =>
    !dependencies.signal?.aborted &&
    dependencies.current() &&
    proof.isCurrent();
  if (!current()) return { errorCode: 'credential_unavailable' };
  return {
    isCurrent: current,
    option: apiKeyOption(
      descriptor,
      proof.model,
      store,
      { ...credential, isCurrent: current },
      dependencies.transport,
    ),
  };
}
