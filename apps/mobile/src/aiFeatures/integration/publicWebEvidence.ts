import { isSettingsOnlyExecutionConsent } from '../../agent/execution/settingsOnlyExecutionConsent';
import { withLiveConsentSignal } from '../../agent/execution/withLiveConsentSignal';
import { t } from '../../i18n';
import { isExecutionConsentCurrent } from '@orot/agent-runtime';
import { publicSearchToolDefinitions } from './publicSearchToolDefinitions';
import { publicWebConsentRequest } from './publicWebConsentRequest';
import {
  protectedExternalReferences,
  type ProtectedExternalReferences,
} from './protectedExternalReferences';
import type {
  EvidenceBatch,
  EvidenceReference,
  EvidenceSearchTool,
  ExecutionConsentPort,
} from '@orot/agent-runtime';
import type { JsonObject, LanguageModelProvider } from '@orot/model-runtime';
import { referenceOnly } from '../../diseaseHypotheses/resultValidation';
import { jsonByteLength, stableJson } from './evidenceUtils';
import {
  PUBLIC_WEB_SOURCE_ID,
  publicWebSources,
} from '../../externalMedicalEvidence/publicWebSources';
import {
  boundedPublicWebRequest,
  PublicWebSearchTimeoutError,
} from './boundedPublicWebRequest';
import { publicWebUnavailableEvidence } from './publicWebUnavailableEvidence';
import {
  PublicSearchOfflineError,
  permitsPublicSearchFallback,
} from './publicSearchFailure';
import { reportPublicSearchProviderFailure } from '../../providers/publicSearchDiagnostics';
import { parsePublicWebQuery } from '../../agent/execution/publicWebQuery';
/** Keep the selected public-search request isolated from private model history. */
export function createPublicWebEvidence(input: {
  readonly selected: Parameters<typeof publicWebConsentRequest>[0] & {
    readonly provider: Pick<LanguageModelProvider, 'id' | 'searchPublicWeb'>;
    readonly remoteProcessing: boolean;
  };
  /** Live can attest the saved grant at call start and resolve its transport on use. */
  readonly prepareSearch?: (
    signal: AbortSignal,
  ) => Promise<LanguageModelProvider['searchPublicWeb']>;
  readonly consent: ExecutionConsentPort;
  readonly now?: () => string;
  readonly restoredReferences?: ProtectedExternalReferences;
  /** Optional conversation research may proceed with an explicit retrieval gap. */
  readonly recoverUnavailable?: boolean;
  readonly beforeDispatch?: (
    query: string,
    signal: AbortSignal,
  ) => Promise<boolean>;
}) {
  const { selected, consent } = input;
  const savedSearch = selected.provider.searchPublicWeb?.bind(
    selected.provider,
  );
  if (!selected.remoteProcessing || (!savedSearch && !input.prepareSearch))
    return undefined;
  const references = protectedExternalReferences(
    'public-web',
    input.restoredReferences,
  );
  const tool: EvidenceSearchTool = {
    ...publicSearchToolDefinitions[0],
    sourceKind: 'external_medical',
    execution: 'external_read_only',
    approvalWait: isSettingsOnlyExecutionConsent(consent)
      ? 'checkpoint-only'
      : undefined,
    additionalModelCalls: 1,
    // Only app-owned topics may cross the recipient boundary.
    parseInput: value =>
      parsePublicWebQuery(value) ? (value as JsonObject) : undefined,
    async search(request, runtime) {
      const prepared = await tool.prepareAuthorizedSearch!(request, runtime);
      return prepared.status === 'authorized' ? prepared.dispatch() : prepared;
    },
    async prepareAuthorizedSearch(request) {
      const parsed = parsePublicWebQuery(request.input);
      const scoped = () =>
        request.allowedScope.sourceKinds.includes('external_medical') &&
        request.allowedScope.timeRange === undefined &&
        (!request.allowedScope.sourceIds ||
          request.allowedScope.sourceIds.includes(PUBLIC_WEB_SOURCE_ID));
      if (
        !parsed ||
        !references.hasSequenceCapacity() ||
        !scoped() ||
        !Number.isSafeInteger(request.resultLimit) ||
        request.resultLimit < 1
      ) {
        throw new Error('The public web query or source scope was invalid.');
      }
      const query = parsed.query as string;
      const identity = () =>
        stableJson({
          run: request.operationRunId,
          key: request.operationKey,
          input: request.input,
          scope: request.allowedScope,
          limit: request.resultLimit,
          bytes: request.maxPayloadBytes,
          executionLimits: request.executionLimits,
        });
      const original = identity();
      if (request.signal.aborted) return { status: 'consent_required' };
      // Resolve availability before checking the durable permission for this request.
      const search = input.prepareSearch
        ? await input.prepareSearch(request.signal)
        : savedSearch;
      if (!search || request.signal.aborted)
        return { status: 'consent_required' };
      const outbound = publicWebConsentRequest(
        selected,
        request.operationRunId,
        query,
        request.signal,
      );
      const approved = await consent.authorize(outbound);
      if (approved !== 'authorized' || request.signal.aborted || !scoped())
        return { status: 'consent_required' };
      let consumed = false;
      return {
        status: 'authorized',
        async dispatch() {
          if (
            consumed ||
            request.signal.aborted ||
            identity() !== original ||
            !scoped()
          )
            throw new Error('Prepared public search is no longer available.');
          consumed = true;
          if (
            input.beforeDispatch &&
            !(await input.beforeDispatch(query, request.signal))
          )
            throw new Error(
              'A local research input changed before public search.',
            );
          if (request.signal.aborted)
            throw new Error('Public web search was cancelled.');
          if (!isExecutionConsentCurrent(consent, outbound))
            throw new Error('Public search permission changed.');
          // Reserve before external dispatch so an exhausted restored counter cannot repeat an identity.
          const sequence = references.nextSequence();
          let result;
          try {
            result = await withLiveConsentSignal(consent, outbound, signal =>
              boundedPublicWebRequest(search, query, signal),
            );
          } catch (error) {
            // Never recover cancellation, unexpected adapter errors, or provenance/storage failures.
            if (
              !request.signal.aborted &&
              input.recoverUnavailable &&
              error instanceof PublicWebSearchTimeoutError
            )
              return publicWebUnavailableEvidence('timeout');
            throw error;
          }
          if (request.signal.aborted)
            throw new Error('Public web search was cancelled.');
          if (!result.ok) reportPublicSearchProviderFailure(result.error.code);
          if (
            !result.ok &&
            input.recoverUnavailable &&
            permitsPublicSearchFallback(result.error)
          )
            return publicWebUnavailableEvidence(
              result.error.connectivity === 'offline'
                ? 'offline'
                : 'unavailable',
            );
          if (
            !result.ok &&
            result.error.code === 'provider_unavailable' &&
            result.error.connectivity === 'offline'
          )
            throw new PublicSearchOfflineError();
          if (!result.ok)
            throw new Error(
              'The selected model could not return cited public web evidence.',
            );
          const response = result.value;
          if (
            !response.text.trim() ||
            !Number.isSafeInteger(response.callCount) ||
            response.callCount < 1
          )
            throw new Error('The public web response was invalid.');
          const at = (input.now ?? (() => new Date().toISOString()))();
          const item = {
            sourceKind: 'external_medical' as const,
            sourceId: PUBLIC_WEB_SOURCE_ID,
            sourceRevision: `retrieved:${at}`,
            evidenceId: `web-result-${sequence}`,
            evidenceRevision: `snapshot:${at}:${sequence}`,
            effectiveTime: null,
            reviewState: 'unknown' as const,
            locator: {
              kind: 'public_web_search',
              provider: 'ChatGPT web search',
              title: t('externalMedicalEvidence.publicSearchSourceTitle'),
              retrievedAt: at,
              revisionBasis: 'retrieval_snapshot',
              sources: response.citations.map(source => ({
                title: source.title,
                url: source.url,
              })),
            },
            content: `Provenance: model-generated explanation from a bounded public web search, not original source passages or personal findings.\n${response.text}`,
          };
          if (!publicWebSources(item))
            throw new Error('Public web source links were invalid.');
          const batch: EvidenceBatch = {
            items: [item],
            conflicts: [],
            coverage: [
              {
                sourceKind: 'external_medical',
                searchedSourceIds: [PUBLIC_WEB_SOURCE_ID],
                gaps: [],
                truncated: true,
                resultLimit: 1,
                returnedCount: 1,
              },
            ],
          };
          if (
            request.executionLimits !== 'unbounded' &&
            jsonByteLength(batch) > request.maxPayloadBytes
          )
            throw new Error('Public web evidence exceeded the payload bound.');
          references.add(referenceOnly(item));
          return batch;
        },
      };
    },
  };
  return {
    tool,
    snapshot: references.snapshot,
    validates: (reference: EvidenceReference) =>
      references.validates(reference),
  };
}
