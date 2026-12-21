import type {
  EvidenceBatch,
  EvidenceSearchOutcome,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { conversationGeneratedTools } from '../aiFeatures/integration/conversationGeneratedTools';
import { toolsFor } from '../aiFeatures/integration/featureServiceExecution';
import { privateEvidenceRagForTurn } from '../aiFeatures/integration/privateEvidenceRag';
import { conversationToolIds } from './conversationToolDeclarations';
import {
  offerConversationTools,
  type ConversationToolRequest,
} from './conversationToolOffer';
import { conversationReadTargets } from './conversationToolRequest';
import { createSelectedRecordingTranscriptTool } from './selectedRecordingTranscriptTool';

/** The two model steps that review one saved visit recording (#3968). */
export type RecordingReviewFeature = 'recording-candidates' | 'recording-recap';

/** The declined result of a read this step's consent does not cover. */
const declined = Object.freeze({ status: 'consent_required' as const });

/**
 * A recording review step, described as facts for the shared builder. The
 * request is about one bound saved recording. It is not a finalized user
 * request, so no save is offered, and the step's own consent covers no
 * search recipient. `readConsent` lists the reads whose kind of source the
 * step's consent covers; the builder leaves the others out as
 * `consent-absent`. Nothing here grants or widens consent.
 */
export function describeRecordingReviewToolRequest(input: {
  readonly feature: RecordingReviewFeature;
  readonly toolCalling: boolean;
  readonly onDevice: boolean;
  readonly data?: AiFeatureLocalData;
  readonly readConsent: readonly string[];
}): ConversationToolRequest {
  return {
    feature: input.feature,
    model: { toolCalling: input.toolCalling, onDevice: input.onDevice },
    searchConsent: [],
    readConsent: input.readConsent,
    contains: [...conversationReadTargets(input.data), 'recording-in-request'],
  };
}

/** The step's `search` is the only path into a read; a shared pre-authorized
 * search would bypass it. */
function ownSearchOnly(tool: EvidenceSearchTool): EvidenceSearchTool {
  const copy = { ...tool };
  delete copy.prepareAuthorizedSearch;
  return copy;
}

function sameSource(
  registry: LocalEvidenceReferenceRegistry,
  alias: string,
  sourceId: string,
) {
  const local = registry.localSourceIds([alias]);
  return local.length === 1 && local[0] === sourceId;
}

/** The selected transcript read, bound to the step's one recording. The
 * shared handler names its source by a turn alias; the step's scope names
 * the same recording by its own ID. Anything else is declined. */
function scopedTranscriptRead(
  tool: EvidenceSearchTool,
  registry: LocalEvidenceReferenceRegistry,
  sourceId: string,
): EvidenceSearchTool {
  return {
    ...ownSearchOnly(tool),
    async search(request, runtime): Promise<EvidenceSearchOutcome> {
      const scope = request.allowedScope;
      if (
        request.signal.aborted ||
        !scope.sourceKinds.includes('personal_record') ||
        (scope.sourceIds !== undefined && !scope.sourceIds.includes(sourceId))
      )
        return declined;
      const result = await tool.search(
        {
          ...request,
          allowedScope: {
            sourceKinds: ['personal_record'],
            ...(scope.timeRange ? { timeRange: scope.timeRange } : {}),
          },
        },
        runtime,
      );
      if ('status' in result) return result;
      if (
        request.signal.aborted ||
        result.items.some(
          item => !sameSource(registry, item.sourceId, sourceId),
        ) ||
        result.coverage.some(coverage =>
          coverage.searchedSourceIds.some(
            id => !sameSource(registry, id, sourceId),
          ),
        )
      )
        return declined;
      const batch: EvidenceBatch = {
        ...result,
        items: result.items.map(item => ({ ...item, sourceId })),
        coverage: result.coverage.map(coverage => ({
          ...coverage,
          searchedSourceIds: coverage.searchedSourceIds.length
            ? [sourceId]
            : [],
        })),
      };
      return batch;
    },
  };
}

/** Same ID, description, input and parser; the step's consent does not
 * cover this read, so it returns its declined result without reading. */
function declinedRead(tool: EvidenceSearchTool): EvidenceSearchTool {
  return { ...ownSearchOnly(tool), search: async () => declined };
}

/**
 * The shared tools for a recording review step. The shared builder decides
 * the list from the same declarations and handlers as every other feature.
 * At execution, only the bound recording's transcript can be read: it is the
 * only data the step's consent covers on either route. Every other offered
 * read returns its declined result before it opens any record.
 */
export function prepareRecordingReviewTools(input: {
  readonly feature: RecordingReviewFeature;
  readonly toolCalling: boolean;
  readonly onDevice: boolean;
  readonly data: AiFeatureLocalData;
  /** The step's own source scope; it is never widened here. */
  readonly scope: { readonly sourceKinds: readonly string[] };
  readonly recording: {
    readonly sourceId: string;
    /** Synchronous fence, checked around each read. */
    readonly current: () => boolean;
    /** The step's own source check, awaited around each read. */
    readonly isCurrent: () => Promise<boolean>;
  };
}) {
  const registry = new LocalEvidenceReferenceRegistry();
  const data: AiFeatureLocalData = {
    ...input.data,
    rag: privateEvidenceRagForTurn(input.data.rag, registry),
  };
  const { sourceId } = input.recording;
  const shared = [
    ...toolsFor(undefined, data, registry, 6, true, 'rag'),
    ...conversationGeneratedTools(data, registry, undefined).tools,
    createSelectedRecordingTranscriptTool(
      data,
      registry,
      { sourceId, isCurrent: input.recording.current },
      input.recording.isCurrent,
    ),
  ];
  const offer = offerConversationTools(
    describeRecordingReviewToolRequest({
      ...input,
      data,
      readConsent: shared
        .filter(tool => input.scope.sourceKinds.includes(tool.sourceKind))
        .map(tool => tool.id),
    }),
  );
  const tools = offer
    .select(shared)
    .map(tool =>
      tool.id === conversationToolIds.recordingTranscript
        ? scopedTranscriptRead(tool, registry, sourceId)
        : declinedRead(tool),
    );
  return { offer, tools };
}
