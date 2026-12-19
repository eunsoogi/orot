import type { JsonObject } from '@orot/model-runtime';
import type {
  EvidenceBatch,
  EvidenceCoverage,
  EvidenceSearchRequest,
  ExternalMedicalQueryConsentPort,
  ExternalMedicalQueryConsentRequest,
  PreparedEvidenceSearch,
} from './evidenceContracts';
import type {
  EuropePmcAdapterPublication,
  EuropePmcEvidenceServicePort,
} from './externalMedicalEvidence';
import { EUROPE_PMC_SOURCE_ID } from './literatureQueryGuidance';

const unavailableGap = 'Europe PMC was unavailable; no publications were retrieved.';
const bibliographyOnlyGap =
  'Europe PMC returned publication metadata, but no abstracts were available.';

export function unreadLiteratureBatch(
  resultLimit: number,
  reason: 'unavailable' | 'bibliography-only',
): EvidenceBatch {
  return {
    items: [],
    conflicts: [],
    coverage: [
      {
        sourceKind: 'external_medical',
        searchedSourceIds: [EUROPE_PMC_SOURCE_ID],
        gaps: [reason === 'unavailable' ? unavailableGap : bibliographyOnlyGap],
        truncated: true,
        resultLimit,
        returnedCount: 0,
      },
    ],
  };
}

/** Matches only the closed, body-free result produced after authorized dispatch. */
export function isUnavailableLiteratureCoverage(value: EvidenceCoverage): boolean {
  return (
    value.sourceKind === 'external_medical' &&
    value.searchedSourceIds.length === 1 &&
    value.searchedSourceIds[0] === EUROPE_PMC_SOURCE_ID &&
    value.gaps.length === 1 &&
    (value.gaps[0] === unavailableGap || value.gaps[0] === bibliographyOnlyGap) &&
    value.returnedCount === 0 &&
    value.truncated &&
    value.requestedTimeRange === undefined &&
    value.coveredTimeRange === undefined &&
    value.selectionMethod === undefined &&
    value.nextCursor === undefined &&
    value.unavailable === undefined
  );
}

/** Keeps the exact approved query in a one-shot live closure; no approval token is persisted. */
export function createExternalMedicalAuthorization(options: {
  service: EuropePmcEvidenceServicePort;
  consent: ExternalMedicalQueryConsentPort;
  parse(value: unknown): JsonObject | undefined;
  unavailable(request: EvidenceSearchRequest): boolean;
  retainUnavailableCoverage?: true;
  toBatch(publications: readonly EuropePmcAdapterPublication[], limit: number): EvidenceBatch;
}) {
  return async (request: EvidenceSearchRequest): Promise<PreparedEvidenceSearch> => {
    const parsed = options.parse(request.input);
    const limit = Math.min(request.resultLimit, 5);
    if (!parsed || options.unavailable(request)) {
      throw new Error('The Europe PMC query or allowed source scope was invalid.');
    }
    if (!Number.isSafeInteger(limit) || limit < 1) {
      throw new Error('The Europe PMC result limit was invalid.');
    }
    const query = parsed.query as string;
    const signal = request.signal;
    const identity = JSON.stringify({ ...request, signal: undefined });
    const outbound: ExternalMedicalQueryConsentRequest = {
      operationRunId: request.operationRunId,
      operationKey: request.operationKey,
      sourceId: EUROPE_PMC_SOURCE_ID,
      query,
      signal: request.signal,
    };
    const current = () => {
      try {
        return (
          options.consent.isAuthorizationCurrent === undefined ||
          options.consent.isAuthorizationCurrent(outbound) === true
        );
      } catch {
        return false;
      }
    };
    try {
      const decision = await options.consent.authorize(outbound);
      if (decision !== 'authorized' || signal.aborted || request.signal !== signal)
        return { status: 'consent_required' };
    } catch {
      return { status: 'consent_required' };
    }
    let consumed = false;
    return {
      status: 'authorized',
      async dispatch() {
        const available = !consumed;
        consumed = true;
        if (
          !available ||
          !current() ||
          signal.aborted ||
          request.signal !== signal ||
          JSON.stringify({ ...request, signal: undefined }) !== identity
        ) {
          return { status: 'consent_required' };
        }
        const controller = new AbortController();
        const abort = () => controller.abort();
        signal.addEventListener('abort', abort, { once: true });
        let stop = () => {};
        try {
          stop = options.consent.subscribeAuthorizationInvalidation?.(outbound, abort) ?? stop;
          if (signal.aborted || controller.signal.aborted || !current())
            return { status: 'consent_required' };
          const result = await options.service.search(query, {
            externalQueryConsented: true,
            signal: controller.signal,
            toolCall: { operationRunId: request.operationRunId, callId: request.operationKey },
          });
          if (controller.signal.aborted || !current() || result.status === 'consent_required')
            return { status: 'consent_required' };
          if (result.status === 'unavailable') {
            if (!options.retainUnavailableCoverage)
              throw new Error('The external query was unavailable.');
            // Preserve a known retrieval failure, never an empty successful
            // result, after the same query and revocation fence have passed.
            return unreadLiteratureBatch(limit, 'unavailable');
          }
          return options.toBatch(result.status === 'available' ? result.publications : [], limit);
        } finally {
          signal.removeEventListener('abort', abort);
          stop();
        }
      },
    };
  };
}
