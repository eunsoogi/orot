import type { LanguageModelProvider, ToolCall } from '@orot/model-runtime';
import {
  isCanonicalNativePublicMedicalResult,
  type ExternalMedicalQueryConsentPort,
  type ExternalMedicalQueryConsentRequest,
  type OutboundProcessingRequest,
} from '@orot/agent-runtime';
import { publicMedicalTopicLabels } from './publicWebQuery';
import { settingsConsentAuthority } from '../../storage/settingsConsentAuthority';
import type { SettingsConsentOwner } from './settingsConsentAuthorization';

export const medGemmaLiteratureSlot = 'medgemma-literature';
export const medGemmaLiteratureIdentity = Object.freeze({
  providerId: 'europe-pmc',
  modelId: 'public-medical-search',
  recipient: 'Europe PMC',
  credentialEpoch: 'medgemma-native-typed-literature-v1',
});

type SearchIdentity = Readonly<
  Pick<
    ExternalMedicalQueryConsentRequest,
    'operationRunId' | 'operationKey' | 'sourceId' | 'query' | 'signal'
  >
>;

/** App-side private port: only the live selected native session for the exact
 * pending tool can implement owns. It is not a JS or provider payload field. */
export interface OwnedMedGemmaMedicalSearch {
  readonly publishNativePublicResult?: ExternalMedicalQueryConsentPort['publishNativePublicResult'];
  owns(search: SearchIdentity): boolean;
  subscribeInvalidation(listener: () => void): () => void;
}

type Binding = {
  readonly search: SearchIdentity;
  readonly owner: OwnedMedGemmaMedicalSearch;
};

const providerSearchOwners = new WeakMap<
  LanguageModelProvider,
  OwnedMedGemmaMedicalSearch
>();

/** A typed provider with no native search owner deliberately gets a denial,
 * never the ordinary provider's Settings credential or permission. */
export function bindMedGemmaMedicalSearchProvider(
  provider: LanguageModelProvider,
  session: {
    medicalSearchOwner?: OwnedMedGemmaMedicalSearch;
    current(): boolean;
    subscribe(listener: () => void): () => void;
  },
  selectionCurrent: () => boolean,
  publication?: ReturnType<typeof createMedGemmaPublicResultAdmission>,
): LanguageModelProvider {
  const owned = session.medicalSearchOwner;
  providerSearchOwners.set(provider, {
    ...(owned?.publishNativePublicResult && {
      publishNativePublicResult: offer =>
        selectionCurrent() &&
        session.current() &&
        (publication
          ? publication.publish(offer, owned.publishNativePublicResult!)
          : owned.publishNativePublicResult!(offer)),
    }),
    owns: search =>
      selectionCurrent() &&
      session.current() &&
      owned?.owns(search) === true &&
      (publication?.ownsSearch(search) ?? true),
    subscribeInvalidation(listener) {
      const a = session.subscribe(listener);
      const b = owned?.subscribeInvalidation(listener);
      return () => {
        a();
        b?.();
      };
    },
  });
  return provider;
}
export function readMedGemmaMedicalSearchProvider(
  provider: LanguageModelProvider,
) {
  return providerSearchOwners.get(provider);
}

/** Only an existing native-bound provider can lend its exact owner to the
 * app's request-local observer wrappers. Never infer ownership from model ID. */
export function preserveOwnedMedGemmaMedicalSearchProvider(
  original: LanguageModelProvider,
  decorated: LanguageModelProvider,
): LanguageModelProvider {
  const owner = providerSearchOwners.get(original);
  if (
    owner &&
    original.id === decorated.id &&
    decorated.capabilities.toolCalling
  )
    providerSearchOwners.set(decorated, owner);
  return decorated;
}

const bound = new WeakMap<OutboundProcessingRequest, Binding>();

function current(binding: Binding) {
  try {
    return !binding.search.signal.aborted && binding.owner.owns(binding.search);
  } catch {
    return false;
  }
}

/** Attach to the exact request before the stock Settings gate runs; a copied
 * request cannot use this witness, and an expired request never falls back. */
export function bindOwnedMedGemmaMedicalConsent(
  outbound: OutboundProcessingRequest,
  search: ExternalMedicalQueryConsentRequest,
  owner: OwnedMedGemmaMedicalSearch,
): boolean {
  const binding = { search: Object.freeze({ ...search }), owner };
  bound.set(outbound, binding);
  return search.sourceId === 'europe-pmc' && current(binding);
}

export function readOwnedMedGemmaMedicalConsent(
  request: OutboundProcessingRequest,
): Binding | undefined {
  return bound.get(request);
}

export async function resolveOwnedMedGemmaMedicalConsent(
  request: OutboundProcessingRequest,
  binding: Binding,
): Promise<SettingsConsentOwner | null> {
  if (
    bound.get(request) !== binding ||
    request.signal !== binding.search.signal ||
    request.operationRunId !== binding.search.operationRunId ||
    request.consentScope?.purpose !== 'public_medical_search' ||
    !request.remoteProcessing ||
    request.providerId !== 'europe-pmc' ||
    request.modelId !== 'public-medical-search' ||
    request.recipient !== 'Europe PMC' ||
    request.allowedScope.sourceKinds[0] !== 'external_medical' ||
    request.allowedScope.sourceKinds.length !== 1 ||
    request.allowedScope.sourceIds?.length !== 1 ||
    request.allowedScope.sourceIds[0] !== 'europe-pmc' ||
    request.allowedScope.timeRange !== undefined ||
    request.payload.messages.length !== 1 ||
    request.payload.messages[0]?.role !== 'user' ||
    request.payload.messages[0].content !== binding.search.query ||
    !current(binding)
  )
    return null;
  const authority = settingsConsentAuthority(medGemmaLiteratureSlot);
  const state = await authority.current();
  if (!state || !current(binding)) return null;
  const epochCurrent = authority.witness(state.generation);
  const isCurrent = () => current(binding) && epochCurrent();
  if (!isCurrent()) return null;
  return {
    slot: medGemmaLiteratureSlot,
    domain: 'medical-search',
    identity: {
      ...medGemmaLiteratureIdentity,
      authorityGeneration: state.generation,
    },
    isCurrent,
    subscribeInvalidation(listener) {
      const a = authority.subscribe(listener);
      const b = binding.owner.subscribeInvalidation(listener);
      return () => {
        a();
        b();
      };
    },
  };
}

type Publish = NonNullable<
  OwnedMedGemmaMedicalSearch['publishNativePublicResult']
>;

export function createMedGemmaPublicResultAdmission() {
  let pending: { id: string; normalizedQuery: string } | undefined;
  let search: SearchIdentity | undefined;
  let attempted = false;
  let accepted = false;
  let retired = false;
  return {
    onToolAwait(call: ToolCall) {
      const labels = publicMedicalTopicLabels(call.arguments);
      if (retired || pending || !call.id || !labels) return false;
      pending = { id: call.id, normalizedQuery: labels.join(' AND ') };
      return true;
    },
    ownsSearch(candidate: SearchIdentity) {
      if (
        retired ||
        !pending ||
        candidate.sourceId !== 'europe-pmc' ||
        candidate.query !== pending.normalizedQuery ||
        candidate.signal.aborted
      )
        return false;
      search ??= candidate;
      return (
        candidate.operationRunId === search.operationRunId &&
        candidate.operationKey === search.operationKey &&
        candidate.signal === search.signal
      );
    },
    retire() {
      retired = true;
    },
    acceptsResume(callId: string) {
      return !retired && accepted && pending?.id === callId;
    },
    async publish(offer: Parameters<Publish>[0], native: Publish) {
      if (
        retired ||
        attempted ||
        !isCanonicalNativePublicMedicalResult(offer) ||
        !search ||
        search.signal.aborted ||
        search.operationRunId !== offer.operationRunId ||
        search.operationKey !== offer.operationKey ||
        pending?.id !== offer.nativeCallId ||
        !offer.isCurrent()
      )
        return false;
      attempted = true;
      accepted =
        (await native(offer)) === true && !retired && offer.isCurrent();
      return accepted;
    },
  };
}

export function freezeMedGemmaToolOffer(call: ToolCall): ToolCall {
  return {
    id: call.id,
    name: call.name,
    arguments: JSON.parse(
      JSON.stringify(call.arguments),
    ) as ToolCall['arguments'],
  };
}
