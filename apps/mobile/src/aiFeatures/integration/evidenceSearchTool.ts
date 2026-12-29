import { personalSearchTiming } from './personalSearchStageDiagnostic';
import { bindResultCoverage } from '../../conversationTools/evidenceSearchCoverage';
import {
  providerObservationEvidence,
  selectedProviderRecordId,
} from './providerObservationEvidence';
import type { EvidenceChunk } from '@orot/rag';
import type {
  EvidenceBatch,
  EvidenceItem,
  EvidenceSearchRequest,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import {
  localQueryDefinition,
  queryInput,
} from '../../conversationTools/evidenceSearchQuery';
import { evidenceRagSearchQuery } from '../../healthEvidence/evidenceCandidateScope';
import type { LocalE5RagService } from '../../rag/localE5RagService';
import type { LocalEvidenceSnapshot } from './evidenceSnapshot';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { healthOverviewEvidence } from './healthOverviewEvidence';
import { scopedEvidenceItems } from './evidenceItemScope';
import { localEvidenceKey } from './evidenceSnapshot';
import { LOCAL_SEARCH_FAILURE_GAP } from './observeLocalSearchFailures';
import { manualHistoryEffectiveDate } from './manualHistoryEvidence';
import {
  jsonByteLength,
  MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
} from './evidenceUtils';
/** Creates one local-only search surface per evidence kind and never returns an out-of-scope item. */
export function createLocalEvidenceSearchTool(input: {
  readonly id: string;
  readonly sourceKind: EvidenceItem['sourceKind'];
  readonly maxResults?: number;
  readonly snapshot?: LocalEvidenceSnapshot;
  readonly registry?: LocalEvidenceReferenceRegistry;
  readonly allowHealthOverview?: boolean;
  readonly observeRankedSearch?: boolean;
  readonly rag: Pick<LocalE5RagService, 'search'>;
  readonly prepareChunks?: (
    chunks: readonly EvidenceChunk[],
    signal: AbortSignal,
  ) => Promise<void>;
  readonly loadSnapshot?: (
    query: string,
    request: EvidenceSearchRequest,
  ) => Promise<LocalEvidenceSnapshot>;
}): EvidenceSearchTool {
  const allowOverview = Boolean(
    input.allowHealthOverview && input.sourceKind === 'personal_record',
  );
  return {
    id: input.id,
    sourceKind: input.sourceKind,
    execution: 'local_read_only',
    ...localQueryDefinition(input.sourceKind, allowOverview),
    async search(request) {
      const parsed = queryInput(request.input, allowOverview);
      if (!parsed) throw new Error('The local evidence query is invalid.');
      const time = personalSearchTiming(
        input.observeRankedSearch === true && !parsed.view,
        request.signal,
      );
      let snapshot = input.snapshot ?? unsearchedSnapshot;
      const coverageFor = bindResultCoverage(
        () => snapshot.coverage,
        request,
        input.sourceKind,
      );
      try {
        if (input.loadSnapshot)
          snapshot = await time('personal_search_snapshot', () =>
            input.loadSnapshot!(parsed.query as string, request),
          );
        if (
          parsed.view === 'health_overview' &&
          input.sourceKind === 'personal_record' &&
          !request.allowedScope.sourceIds
        ) {
          if (!input.registry)
            throw new Error('Overview source validation is unavailable.');
          return healthOverviewEvidence(
            snapshot,
            input.registry,
            request,
            input.maxResults ?? request.resultLimit,
          );
        }
        const candidates = scopedEvidenceItems(
          snapshot.items,
          request,
          input.sourceKind,
          item => manualHistoryEffectiveDate(item, input.registry),
        );
        const candidateKeys = new Set(candidates.map(localEvidenceKey));
        const chunks = snapshot.chunks.filter(chunk =>
          candidateKeys.has(
            localEvidenceKey({
              sourceId: chunk.metadata.sourceId,
              evidenceId: chunk.metadata.evidenceId,
            }),
          ),
        );
        if (candidates.length === 0 || chunks.length === 0) {
          const items: EvidenceItem[] = [];
          return {
            items,
            coverage: [coverageFor(items, false)],
            conflicts: [],
          } satisfies EvidenceBatch;
        }
        // Index only the scoped candidates.
        if (request.signal.aborted)
          throw new Error('The local evidence request was cancelled.');
        if (input.prepareChunks)
          await time('personal_search_index', () =>
            input.prepareChunks!(chunks, request.signal),
          );
        if (request.signal.aborted)
          throw new Error('The local evidence request was cancelled.');
        // Ranking may expand concept keys without changing the admitted candidates.
        const hits = await time('personal_search_rank_adapter', () =>
          input.rag.search(
            evidenceRagSearchQuery(parsed.query as string),
            chunks,
            request.resultLimit,
            { signal: request.signal },
          ),
        );
        const byKey = new Map(
          candidates.map(item => [localEvidenceKey(item), item]),
        );
        const selected: EvidenceItem[] = [];
        const seen = new Set<string>();
        let omittedForPayload = false;
        const maxPayloadBytes = Math.min(
          request.maxPayloadBytes,
          MAX_FEATURE_EVIDENCE_PAYLOAD_BYTES,
        );
        // Page size limits retrieval work, not the cumulative evidence or item bytes.
        for (const hit of hits.slice(
          0,
          Math.min(
            request.resultLimit,
            input.maxResults ?? request.resultLimit,
          ),
        )) {
          const item = byKey.get(localEvidenceKey(hit.chunk.metadata));
          if (!item || seen.has(localEvidenceKey(item))) continue;
          const candidate = [...selected, item];
          const candidateCoverage = coverageFor(
            candidate,
            hits.length >= request.resultLimit || omittedForPayload,
            omittedForPayload
              ? '일부 근거가 요청 크기 제한으로 제외되었어요.'
              : undefined,
          );
          if (
            request.executionLimits !== 'unbounded' &&
            jsonByteLength({
              items: candidate,
              coverage: [candidateCoverage],
              conflicts: [],
            }) > maxPayloadBytes
          ) {
            omittedForPayload = true;
            continue;
          }
          selected.push(item);
          seen.add(localEvidenceKey(item));
        }
        const projected =
          input.sourceKind === 'personal_record' &&
          input.registry &&
          snapshot.personalRecords
            ? providerObservationEvidence(
                selected,
                snapshot.personalRecords,
                input.registry,
                selectedProviderRecordId(
                  input.registry,
                  selected,
                  request.allowedScope.sourceIds,
                ),
                Boolean(request.allowedScope.timeRange),
              )
            : selected;
        return {
          items: projected,
          coverage: [
            coverageFor(
              projected,
              hits.length >= request.resultLimit ||
                omittedForPayload ||
                selected.length < hits.length,
              omittedForPayload
                ? '일부 근거가 요청 크기 제한으로 제외되었어요.'
                : undefined,
            ),
          ],
          conflicts: [],
        } satisfies EvidenceBatch;
      } catch {
        const items: EvidenceItem[] = [];
        // Optional reviewed-memory lookup failures degrade to a non-blocking
        // unavailable read so valid personal records can still produce a report.
        if (input.sourceKind === 'reviewed_memory') {
          return {
            items,
            coverage: [
              {
                sourceKind: 'reviewed_memory',
                searchedSourceIds: [],
                gaps: ['local_read_unavailable'],
                truncated: false,
                unavailable: true,
                resultLimit: request.resultLimit,
                returnedCount: 0,
              },
            ],
            conflicts: [],
          } satisfies EvidenceBatch;
        }
        return {
          items,
          coverage: [coverageFor(items, true, LOCAL_SEARCH_FAILURE_GAP)],
          conflicts: [],
        } satisfies EvidenceBatch;
      }
    },
  };
}
// An unexecuted tool cannot claim a complete inventory.
const unsearchedSnapshot: LocalEvidenceSnapshot = {
  inventory: {
    inventoryComplete: false,
    availableKinds: [],
    queriedKinds: [],
    unsupportedKinds: [],
    truncatedKinds: [],
  },
  items: [],
  chunks: [],
  coverage: [],
  gaps: [],
  batchFor: () => ({ items: [], coverage: [], conflicts: [] }),
};
