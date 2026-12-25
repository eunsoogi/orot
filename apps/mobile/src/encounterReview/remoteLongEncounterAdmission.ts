import type { ExecutionConsentPort } from '@orot/agent-runtime';
import type { resolveSelectedAiProvider } from '../aiFeatures/integration/provider';
import type { ProviderSelection } from '../providers/selection/types';
import { providerSelectionStore } from '../providers/selection/keychainSelectionStore';
import { selectedChatGPTAccountId } from '../aiFeatures/integration/savedChatGPTModelLabel';
import { chatGPTPlanEncounterPage } from './chatGPTPlanEncounterPage';
import { selectedPlanPageNativeOwner } from './chatGPTPlanNativePageOwner';
import type { NativeChatGPTEncounterPageOwner } from './chatGPTPlanPageDispatch';
export type { NativeChatGPTEncounterPageOwner } from './chatGPTPlanPageDispatch';
import { bindRemoteEncounterPageAuthority } from './remoteEncounterPageAuthority';
import { encounterPageModel } from './encounterPageModel';
import { extractLocalTranscriptPages } from './extractLocalTranscriptPages';
import { openLocalTranscriptPages } from './localTranscriptPages';
import { sendsEncounterPagesThroughSelectedModel } from '../providers/encounterPages/encounterPageRoutes';

/** A remote long review keeps only a live owner, not reusable payload approval. */
export async function admitRemoteLongEncounter(input: {
  readonly choice: ProviderSelection;
  readonly selectionCurrent: () => boolean;
  readonly sourceId: string;
  readonly lifetime: AbortSignal;
  readonly signal: AbortSignal;
  readonly resolve: typeof resolveSelectedAiProvider;
  readonly consent: ExecutionConsentPort;
  readonly nativePlan?: NativeChatGPTEncounterPageOwner;
}) {
  const { choice, sourceId, lifetime, signal, resolve, consent } = input;
  // Private Cloud Compute and a registered API-key vendor share the exact
  // selected-model page execution: one bounded request per page with its own
  // consent check.
  const perPage = sendsEncounterPagesThroughSelectedModel(choice.providerId);
  const plan = !perPage && selectedChatGPTAccountId(choice);
  if (!perPage && !plan) return 'model-unavailable' as const;
  const { settingsConsentCredential } =
    require('../agent/execution/settingsConsentCredential') as typeof import('../agent/execution/settingsConsentCredential');
  const { resolveSettingsConsentTarget } =
    require('../agent/execution/settingsConsentOwner') as typeof import('../agent/execution/settingsConsentOwner');
  const { isSettingsOnlyExecutionConsent } =
    require('../agent/execution/useInferenceConsent') as typeof import('../agent/execution/useInferenceConsent');
  const { canReuseConsent, consentRevision } =
    require('../agent/execution/consentRevision') as typeof import('../agent/execution/consentRevision');
  const revision = consentRevision();
  const credential = await settingsConsentCredential(choice.providerId).catch(
    () => null,
  );
  const permitted = () =>
    credential?.isCurrent() === true &&
    canReuseConsent() &&
    consentRevision() === revision;
  const active = () =>
    !lifetime.aborted && input.selectionCurrent() && permitted();
  if (signal.aborted || lifetime.aborted || !input.selectionCurrent())
    return null;
  // Ask for the model before the bridge and consent checks. A missing account or
  // key leaves no credential either, and must be reported as the model.
  const selected = await resolve();
  if (selected.status === 'unavailable') return 'model-unavailable' as const;
  // The caller first reports a stopped Start or a changed selection. What is
  // left is the credential or the permission, as in a short review.
  if (!permitted()) return 'consent-denied' as const;
  // Resolve at Start so the bridge may be installed after the service loads.
  // An installed bridge can lack its canonical store or protection at this Start.
  const bridge =
    plan && !input.nativePlan ? selectedPlanPageNativeOwner() : undefined;
  const nativePlan = plan
    ? (input.nativePlan ?? ((await bridge?.isReady()) ? bridge : undefined))
    : undefined;
  // A selected Plan model still needs native admission even if its bridge
  // is absent. Neither the transcript nor the model settings explain that.
  if (plan && !nativePlan) return 'request-failed' as const;
  if (!isSettingsOnlyExecutionConsent(consent)) return null;
  if (
    signal.aborted ||
    selected.status !== 'ready' ||
    !selected.remoteProcessing ||
    selected.option.privacyBoundary !== 'selected-context-remote' ||
    selected.provider.id !== choice.providerId ||
    selected.selection.providerId !== choice.providerId ||
    selected.selection.modelId !== choice.modelId ||
    selected.option.provider.id !== choice.providerId ||
    selected.option.modelId !== choice.modelId ||
    selected.modelId !== choice.modelId
  )
    return null;
  const target = {
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: selected.recipient,
  };
  const owner = await resolveSettingsConsentTarget(
    'conversation',
    'model',
    { ...target, signal: lifetime },
    'encounter_transcript_review',
  ).catch(() => null);
  if (
    !owner ||
    !active() ||
    signal.aborted ||
    owner.identity.credentialEpoch !== credential?.epoch
  )
    return 'consent-denied' as const;
  const authority = bindRemoteEncounterPageAuthority({
    owner,
    target,
    sourceId,
    consent,
    active,
  });
  if (!authority) return null;
  return {
    isCurrent: authority.current,
    // The same selection with a retired authority lost its credential or its
    // permission, also while a page request was running.
    denied: () =>
      authority.denied() ||
      (!signal.aborted &&
        !lifetime.aborted &&
        input.selectionCurrent() &&
        !authority.current()),
    subscribe(listener: () => void) {
      const stop = authority.subscribe(listener);
      const stopChoice = providerSelectionStore.subscribeChanges(listener);
      const stopCredential = credential?.subscribe(listener);
      return () => {
        stop();
        stopChoice();
        stopCredential?.();
      };
    },
    async extract(
      read: Parameters<typeof openLocalTranscriptPages>[0],
      executionId: string,
      progress?: (completed: number) => void,
    ) {
      const extract = nativePlan
        ? chatGPTPlanEncounterPage({
            sourceId,
            selected,
            consent: authority.port,
            executionId,
            current: () =>
              !read.signal.aborted &&
              authority.current() &&
              read.ownerCurrent(),
            native: nativePlan,
          })
        : encounterPageModel({
            sourceId,
            selected,
            consent: authority.port,
            executionId,
            selectionCurrent: () => authority.current() && read.ownerCurrent(),
          });
      if (!extract) return;
      const pages = await openLocalTranscriptPages(read);
      return extractLocalTranscriptPages({
        sourceId,
        signal: read.signal,
        pages,
        selectionCurrent: authority.current,
        // A rejected candidate is reportable only while the same page owner is current.
        reportInvalidCandidates: true,
        // Report only the same validated, current batches as the on-device route.
        progress,
        extract,
      });
    },
  };
}
