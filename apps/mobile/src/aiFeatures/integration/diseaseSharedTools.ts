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
async function diseaseSearchGrants({
  consent,
  external,
  selected,
  runId,
  signal,
}: DiseaseToolsInput): Promise<string[]> {
  if (!isSettingsOnlyExecutionConsent(consent) || signal.aborted) return [];
  const topics = defaultPublicSearchInput(DISEASE_REQUEST);
  const web = async () => {
    const query = parsePublicWebQuery(topics)?.query;
    if (!external.publicWebTool || typeof query !== 'string' || !query)
      return false;
    const request = publicWebConsentRequest(selected, runId, query, signal);
    return (
      (await consent.authorize(request)) === 'authorized' &&
      consent.isAuthorizationCurrent?.(request) === true
    );
  };
  const literature = async () => {
    if (
      !external.tools.some(tool => tool.id === conversationToolIds.literature)
    )
      return false;
    const labels = publicMedicalTopicLabels(topics);
    if (!labels?.length) return false;
    const port = publicMedicalQueryConsent(consent);
    const request = {
      operationRunId: runId,
      operationKey: 'disease-search-offer',
      sourceId: 'europe-pmc' as const,
      query: labels.join(' AND '),
      signal,
    };
    return (
      (await port.authorize(request)) === 'authorized' &&
      port.isAuthorizationCurrent?.(request) === true
    );
  };
  const [publicWeb, medicalSearch] = await Promise.all([
    web().catch(() => false),
    literature().catch(() => false),
  ]);
  return signal.aborted
    ? []
    : [
        ...(publicWeb ? [conversationToolIds.web] : []),
        ...(medicalSearch ? [conversationToolIds.literature] : []),
      ];
}

/** Assemble the same local and public handlers used by Conversation, then ask
 * the declaration-driven builder which ones this analysis is allowed to use. */
export async function prepareDiseaseSharedTools(input: DiseaseToolsInput) {
  const { data, registry, selected, external, signal, runId } = input;
  const offer = offerConversationTools({
    feature: input.feature,
    model: {
      toolCalling: selected.provider.capabilities.toolCalling === true,
      onDevice: isOnDeviceAppDataSelection(selected),
    },
    contains: conversationReadTargets(data),
    searchConsent: await diseaseSearchGrants(input),
  });
  const tools = offer.select([
    ...input.researchInputs.wrap([
      ...toolsFor(undefined, data, registry, 6, true, 'rag'),
      ...conversationGeneratedTools(data, registry, undefined).tools,
    ]),
    ...external.tools,
  ]);
  const publicWebTool = offer.offers(conversationToolIds.web)
    ? external.publicWebTool
    : undefined;
  const publicSearch =
    !publicWebTool && external.publicWebTool && !signal.aborted
      ? ({ status: 'consent_required' } as const)
      : await runDefaultPublicSearch({
          tool: publicWebTool,
          operationRunId: runId,
          request: DISEASE_REQUEST,
          signal,
        });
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
          usesPublicWeb: Boolean(publicWebTool),
        }
      : undefined,
  };
}
