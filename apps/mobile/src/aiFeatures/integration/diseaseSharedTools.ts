import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { isOnDeviceAppDataSelection } from '../../agent/execution/appDataModelAllowlist';
import { publicMedicalQueryConsent } from '../../agent/execution/publicMedicalQueryConsent';
import {
  publicMedicalTopicLabels,
  parsePublicWebQuery,
} from '../../agent/execution/publicWebQuery';
import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import type { DiseaseHypothesisRunOutcome } from '../../diseaseHypotheses/types';
import { publicWebSources } from '../../externalMedicalEvidence/publicWebSources';
import { conversationToolIds } from '../../conversationTools/conversationToolDeclarations';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from '../../conversationTools/conversationToolOffer';
import { conversationReadTargets } from '../../conversationTools/conversationToolRequest';
import { conversationGeneratedTools } from './conversationGeneratedTools';
import { DISEASE_REQUEST } from './diseaseConversationEvidence';
import {
  annotatePublicSearchLimit,
  defaultPublicSearchInput,
  runDefaultPublicSearch,
} from './defaultPublicSearch';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { toolsFor } from './featureServiceExecution';
import type { AiFeatureLocalData } from './localData';
import type { requireSelectedAi } from './provider';
import { publicWebConsentRequest } from './publicWebConsentRequest';
import { publicWebUnavailableEvidence } from './publicWebUnavailableEvidence';
import type { createResearchInputTracker } from './researchInputTracker';
import type { createSelectedExternalEvidence } from './selectedExternalEvidence';

type DiseaseToolsInput = {
  readonly feature: ConversationToolRequest['feature'];
  readonly selected: ReturnType<typeof requireSelectedAi>;
  readonly consent: ExecutionConsentPort;
  readonly external: ReturnType<typeof createSelectedExternalEvidence>;
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly researchInputs: ReturnType<typeof createResearchInputTracker>;
  readonly runId: string;
  readonly signal: AbortSignal;
};

/** Read each existing recipient-specific grant without opening a provider or
 * dispatching a query. Unmarked ports might prompt; the Disease run must not
 * acquire new permission when it builds its tool list. Actual dispatch still
 * reauthorizes the exact query through the existing tool handler. */
async function diseaseSearchWitnesses(
  { consent, external, selected, runId, signal }: DiseaseToolsInput,
  candidates?: readonly string[],
): Promise<ReadonlyMap<string, () => boolean>> {
  if (!isSettingsOnlyExecutionConsent(consent) || signal.aborted)
    return new Map();
  const topics = defaultPublicSearchInput(DISEASE_REQUEST);
  const web = async () => {
    const query = parsePublicWebQuery(topics)?.query;
    if (!external.publicWebTool || typeof query !== 'string' || !query) return;
    const request = publicWebConsentRequest(selected, runId, query, signal);
    if ((await consent.authorize(request)) === 'authorized')
      return () => consent.isAuthorizationCurrent?.(request) === true;
  };
  const literature = async () => {
    if (
      !external.tools.some(tool => tool.id === conversationToolIds.literature)
    )
      return;
    const labels = publicMedicalTopicLabels(topics);
    if (!labels?.length) return;
    const port = publicMedicalQueryConsent(consent);
    const request = {
      operationRunId: runId,
      operationKey: 'disease-search-offer',
      sourceId: 'europe-pmc' as const,
      query: labels.join(' AND '),
      signal,
    };
    if ((await port.authorize(request)) === 'authorized')
      return () => port.isAuthorizationCurrent?.(request) === true;
  };
  const [publicWeb, medicalSearch] = await Promise.all([
    !candidates || candidates.includes(conversationToolIds.web)
      ? web().catch(() => undefined)
      : undefined,
    !candidates || candidates.includes(conversationToolIds.literature)
      ? literature().catch(() => undefined)
      : undefined,
  ]);
  const current = (check?: () => boolean) => {
    try {
      return check?.() === true;
    } catch {
      return false;
    }
  };
  const witnesses = new Map<string, () => boolean>();
  if (!signal.aborted) {
    if (current(publicWeb))
      witnesses.set(conversationToolIds.web, () => current(publicWeb));
    if (current(medicalSearch))
      witnesses.set(conversationToolIds.literature, () =>
        current(medicalSearch),
      );
  }
  return witnesses;
}

async function diseaseSearchGrants(
  input: DiseaseToolsInput,
  candidates?: readonly string[],
) {
  return [...(await diseaseSearchWitnesses(input, candidates)).keys()];
}

/** Assemble the same local and public handlers used by Conversation, then ask
 * the declaration-driven builder which ones this analysis is allowed to use. */
export async function prepareDiseaseSharedTools(input: DiseaseToolsInput) {
  const { data, registry, selected, external, signal, runId } = input;
  const buildOffer = (searchConsent: string[]) =>
    offerConversationTools({
      feature: input.feature,
      model: {
        toolCalling: selected.provider.capabilities.toolCalling === true,
        onDevice: isOnDeviceAppDataSelection(selected),
      },
      contains: conversationReadTargets(data),
      searchConsent,
    });
  const preflightGrants = await diseaseSearchGrants(input);
  const preflightOffer = buildOffer(preflightGrants);
  const publicWebTool = preflightOffer.offers(conversationToolIds.web)
    ? external.publicWebTool
    : undefined;
  const preflightSearch =
    !publicWebTool && external.publicWebTool && !signal.aborted
      ? ({ status: 'consent_required' } as const)
      : await runDefaultPublicSearch({
          tool: publicWebTool,
          operationRunId: runId,
          request: DISEASE_REQUEST,
          signal,
        });
  // Preflight may await a grant change or a provider failure. Recheck the
  // originally eligible recipients before exposing the final tool inventory.
  const remainingGrants = preflightGrants.filter(
    id =>
      id !== conversationToolIds.web ||
      preflightSearch.status !== 'consent_required',
  );
  const currentGrants = await diseaseSearchGrants(input, remainingGrants);
  const offer = buildOffer(currentGrants);
  const publicSearch =
    publicWebTool && !offer.offers(conversationToolIds.web) && !signal.aborted
      ? ({ status: 'consent_required' } as const)
      : preflightSearch;
  const tools = offer.select([
    ...input.researchInputs.wrap([
      ...toolsFor(undefined, data, registry, 6, true, 'rag'),
      ...conversationGeneratedTools(data, registry, undefined).tools,
    ]),
    ...external.tools,
  ]);
  // Only an attempted, unavailable lookup is model-visible as a gap. A
  // denied lookup never becomes evidence or makes its ID available.
  const initialEvidence =
    publicSearch.status === 'success'
      ? publicSearch.batch
      : publicSearch.status === 'unavailable' && publicWebTool
        ? publicWebUnavailableEvidence(publicSearch.reason ?? 'unavailable')
        : { items: [], coverage: [], conflicts: [] };
  return {
    offer,
    tools,
    refreshExternalToolOffers: (
      ids: readonly string[],
      offerSignal: AbortSignal,
    ) =>
      diseaseSearchWitnesses(
        { ...input, signal: offerSignal },
        currentGrants.filter(id => ids.includes(id)),
      ),
    publicSearch,
    initialEvidence,
    publicWebAttempted: Boolean(publicWebTool),
    annotate(
      outcome: DiseaseHypothesisRunOutcome,
    ): DiseaseHypothesisRunOutcome {
      // A later tool call recovered the failed preflight only if the visible
      // result cites a valid web source issued by this run, not merely because
      // some fetch returned or a cited locator looks like a public link.
      if (
        (publicSearch.status === 'unavailable' ||
          publicSearch.status === 'empty') &&
        outcome.status === 'workflow' &&
        outcome.result.status === 'result' &&
        Array.isArray(outcome.result.citations) &&
        outcome.result.citations.some(
          reference =>
            reference &&
            typeof reference === 'object' &&
            publicWebSources(reference) &&
            external.validates(reference),
        )
      )
        return outcome;
      return annotatePublicSearchLimit(outcome, publicSearch);
    },
    external: tools.some(tool => tool.sourceKind === 'external_medical')
      ? {
          validates: external.validates,
          usesPublicWeb: offer.offers(conversationToolIds.web),
        }
      : undefined,
  };
}
