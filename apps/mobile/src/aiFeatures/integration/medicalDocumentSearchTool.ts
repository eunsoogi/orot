import { stableEvidenceReference } from './stableEvidenceReference';
import { stableJson } from './evidenceUtils';
import { appDataReads } from '../../conversationTools/appDataReads';
import type {
  EvidenceReference,
  EvidenceItem,
  EvidenceSearchOutcome,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import type { ResolveHealthContextWindow } from '../../healthEvidence/healthContext/availableWindow';
import { includeMedicalDocumentHistory } from '../../healthEvidence/medicalDocumentAvailability';
import {
  MEDICAL_DOCUMENT_SEARCH_GUIDANCE,
  MEDICAL_DOCUMENT_USE_GUIDANCE,
} from '../../healthEvidence/medicalDocumentGuidance';
import { createLocalEvidenceSearchTool } from './evidenceSearchTool';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import {
  indexChangedFeatureEvidence,
  loadFeatureEvidenceSnapshot,
} from './featureEvidenceSnapshot';
import type { AiFeatureLocalData } from './localData';

export const MEDICAL_DOCUMENT_TOOL_ID = appDataReads.documents;

const PERIOD_NOT_SET =
  'No documents were searched because the summary period is not set yet. Call local-health-context first, then search documents again.';

/**
 * Searches only excerpts of user-imported medical documents for features whose
 * main reader (for example local-health-context) cannot see documents.
 *
 * The period is read at search time so that it follows the window the summary
 * has admitted. Until a period is fixed, it returns no documents, so the call
 * order cannot let other dates into the model input. Documents with a confirmed
 * exam date outside it are excluded and counted in coverage; date-unknown
 * documents stay eligible and labelled.
 * `admits` accepts a final citation only if this tool returned it in this run.
 */
export function createMedicalDocumentSearchTool(input: {
  readonly data: AiFeatureLocalData;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly period: () => HealthContextWindow | undefined;
}): {
  readonly tool: EvidenceSearchTool;
  admits(reference: EvidenceReference, window: HealthContextWindow): boolean;
  ownsPromptEvidence(item: EvidenceItem): boolean;
} {
  const returned = new Set<string>();
  const promptItems = new Map<string, { content: string; period: string }>();
  const key = (reference: EvidenceReference) =>
    JSON.stringify([
      reference.sourceId,
      reference.evidenceId,
      reference.evidenceRevision,
    ]);
  const tool = createLocalEvidenceSearchTool({
    id: MEDICAL_DOCUMENT_TOOL_ID,
    sourceKind: 'personal_record',
    registry: input.registry,
    rag: input.data.rag,
    prepareChunks: (chunks, signal) =>
      indexChangedFeatureEvidence(input.data, { chunks }, signal),
    async loadSnapshot(query, request) {
      const window = input.period();
      if (!window) throw new Error('The summary period is not set.');
      return loadFeatureEvidenceSnapshot(
        input.data,
        input.registry,
        request.signal,
        query,
        {
          selection: 'medical_documents',
          timeRange: {
            fromInclusive: window.fromInclusive,
            toExclusive: window.toExclusive,
          },
        },
        true,
      );
    },
  });
  return {
    tool: {
      ...tool,
      description:
        'Search only medical documents the user imported, such as checkup results, by topic, test name or title. ' +
        'Call local-health-context first: documents are searched only within the summary period it sets. ' +
        MEDICAL_DOCUMENT_SEARCH_GUIDANCE +
        MEDICAL_DOCUMENT_USE_GUIDANCE,
      async search(request, runtime): Promise<EvidenceSearchOutcome> {
        const window = input.period();
        if (!window)
          return {
            items: [],
            coverage: [
              {
                sourceKind: 'personal_record',
                searchedSourceIds: [],
                gaps: [PERIOD_NOT_SET],
                truncated: true,
                resultLimit: request.resultLimit,
                returnedCount: 0,
              },
            ],
            conflicts: [],
          };
        const period = stableJson(window);
        const batch = await tool.search(request, runtime);
        if ('items' in batch)
          for (const item of batch.items) {
            returned.add(key(item));
            if (
              !request.signal.aborted &&
              stableJson(input.period()) === period
            )
              promptItems.set(stableEvidenceReference(item), {
                content: item.content,
                period,
              });
          }
        return batch;
      },
    },
    ownsPromptEvidence(item) {
      const current = input.period();
      const proof = promptItems.get(stableEvidenceReference(item));
      return Boolean(
        current &&
        proof?.content === item.content &&
        proof.period === stableJson(current),
      );
    },
    admits(reference, window) {
      if (!returned.has(key(reference))) return false;
      const effectiveTime =
        input.registry.resolve(reference)?.effectiveTime ??
        reference.effectiveTime;
      if (!effectiveTime) return true;
      const time = Date.parse(effectiveTime);
      return (
        time >= Date.parse(window.fromInclusive) &&
        time < Date.parse(window.toExclusive)
      );
    },
  };
}

/**
 * The summary's "all available history" period, widened to imported
 * documents so a document-only history, or documents older than the first
 * health record, still fall inside it.
 */
export function resolveSummaryHistoryWindow(
  data: AiFeatureLocalData,
): ResolveHealthContextWindow | undefined {
  const resolve = data.resolveHealthContextWindow;
  const documentsFrom = data.readMedicalDocumentAvailableFrom;
  if (!resolve || !documentsFrom) return resolve;
  return async (signal, endAt = new Date().toISOString(), timeZone) => {
    const zone = timeZone ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
    const window = await resolve(signal, endAt, zone);
    return includeMedicalDocumentHistory(
      window,
      await documentsFrom(endAt, signal),
      endAt,
      zone,
    );
  };
}

/**
 * The summary period when every cited reference is a document this run's
 * document tool returned: a document-only summary has no health-context
 * reference to admit a period, so the chosen period is used instead.
 */
export function documentOnlySummaryWindow(
  documents: ReturnType<typeof createMedicalDocumentSearchTool>,
  references: readonly EvidenceReference[],
  chosen: HealthContextWindow | undefined,
): HealthContextWindow | undefined {
  return chosen &&
    references.length &&
    references.every(reference => documents.admits(reference, chosen))
    ? chosen
    : undefined;
}
