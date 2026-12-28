import { scopedApiKeyDescriptor } from './anthropicWorkspaceScope';
import type { ProviderErrorCode } from '@orot/model-runtime';
import { captureApiKeyCatalogSequence } from './apiKeyAccountCatalog';
import { savedAnthropicAccountModel } from './anthropicAccountCatalog';
import { parseAnthropicCatalogPage } from './anthropicCatalogPage';
import {
  connectionErrorKind,
  fetchApiModelCatalogTransport,
  providerErrorFor,
} from './apiKeyHttp';
import type {
  ApiKeyConsentCredential,
  ApiKeyCredentialStore,
} from './apiKeyCredentialStore';
import type {
  ApiHttpTransport,
  ApiKeyProviderDescriptor,
  ApiModelSummary,
} from './apiKeyProviderTypes';
import { hasCatalogFailureSignal, isRecord } from './wireJson';

type ModelProof = {
  readonly model: ApiModelSummary;
  isCurrent(): boolean;
};
type Result = ModelProof | { readonly errorCode: ProviderErrorCode };
type Options = {
  readonly transport?: ApiHttpTransport;
  readonly signal?: AbortSignal;
  readonly current: () => boolean;
  readonly confirm: () => Promise<boolean>;
  readonly membershipOnly: boolean;
};
type Cache = {
  readonly epoch: string;
  readonly modelId: string;
  readonly proof: ModelProof;
  readonly freshThrough: number;
};
const selectedReports = new WeakMap<ApiKeyCredentialStore, Cache>();
// Alias resolution can change on the service. Reuse only recently fetched
// limits for a new run; an already-admitted run keeps its exact request facts.
const reportModelFreshnessMs = 60_000;
const retired = { errorCode: 'credential_unavailable' } as const;
const unavailable = { errorCode: 'provider_unavailable' } as const;
const malformed = { errorCode: 'malformed_response' } as const;

/** One bodyless authenticated model read. This cache never overwrites the
 * Settings inventory or grants a new modality, disclosure or provider choice. */
export async function loadAnthropicReportModel(
  descriptor: ApiKeyProviderDescriptor,
  store: ApiKeyCredentialStore,
  credential: ApiKeyConsentCredential,
  modelId: string,
  options: Options,
): Promise<Result> {
  const inventory = captureApiKeyCatalogSequence(descriptor);
  const current = () =>
    !options.signal?.aborted &&
    options.current() &&
    credential.isCurrent() &&
    inventory();
  const confirm = async () =>
    current() && (await options.confirm()) && current();
  const stored = await savedAnthropicAccountModel(
    descriptor,
    credential,
    modelId,
  );
  if (!(await confirm())) return retired;
  if (
    stored?.isCurrent() &&
    (options.membershipOnly || stored.model.reportOutputMaximum !== undefined)
  )
    return stored;

  const cached = selectedReports.get(store);
  if (
    cached?.epoch === credential.epoch &&
    cached.modelId === modelId &&
    cached.proof.isCurrent() &&
    (options.membershipOnly || Date.now() <= cached.freshThrough)
  )
    return cached.proof;
  if (options.membershipOnly || !descriptor.wire.reportModelRequest)
    return unavailable;

  const key = await store.requestKey(credential.epoch);
  if (!key || !(await confirm())) return retired;

  let response;
  try {
    response = await (options.transport ?? fetchApiModelCatalogTransport)(
      scopedApiKeyDescriptor(
        descriptor,
        credential.anthropicWorkspace?.workspaceId,
      ).wire.reportModelRequest!(key, modelId),
      options.signal,
    );
  } catch (error) {
    if (!(await confirm())) return retired;
    return {
      errorCode: providerErrorFor(
        connectionErrorKind(error),
        descriptor.displayName,
      ).code,
    };
  }
  if (!(await confirm())) return retired;
  if (response.status === 404) return unavailable;
  if (response.status < 200 || response.status >= 300)
    return {
      errorCode: providerErrorFor(
        descriptor.wire.classifyFailure(response.status, response.json),
        descriptor.displayName,
      ).code,
    };
  if (
    response.status !== 200 ||
    response.catalogPageSignals?.contentRange ||
    response.catalogPageSignals?.linkNext ||
    !isRecord(response.json) ||
    hasCatalogFailureSignal(response.json)
  )
    return malformed;

  const parsed = parseAnthropicCatalogPage({ data: [response.json] }, true);
  if (!parsed) return malformed;
  const model = parsed.models[0];
  if (!model) return unavailable;
  if (model.reportOutputMaximum === undefined) return malformed;

  // Anthropic resolves aliases on this exact authenticated endpoint. The returned
  // canonical ID must not replace the saved/wire ID or any consent scope. The
  // report profile carries no photo/document/public search capability upgrades.
  const proof = {
    model: {
      id: modelId,
      displayName: stored?.model.displayName ?? model.displayName,
      reportOutputMaximum: model.reportOutputMaximum,
      ...(model.contextWindowTokens !== undefined && {
        contextWindowTokens: model.contextWindowTokens,
      }),
      ...(model.id === modelId &&
        stored?.model.publicSearch === true && {
          publicSearch: true as const,
        }),
    },
    isCurrent: () => credential.isCurrent() && inventory(),
  };
  selectedReports.set(store, {
    epoch: credential.epoch,
    modelId,
    proof,
    freshThrough: Date.now() + reportModelFreshnessMs,
  });
  return proof;
}
