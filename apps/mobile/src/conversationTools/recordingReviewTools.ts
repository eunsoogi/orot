import type {
  EvidenceBatch,
  EvidenceSearchOutcome,
  EvidenceSearchTool,
} from '@orot/agent-runtime';
import type { AiFeatureLocalData } from '../aiFeatures/integration/localData';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { privateEvidenceRagForTurn } from '../aiFeatures/integration/privateEvidenceRag';
import { offerConversationTools } from './conversationToolOffer';
import { unboundToolResults } from './offeredToolCompletion';
import { createSelectedRecordingTranscriptTool } from './selectedRecordingTranscriptTool';

/** The two model steps that review one saved visit recording (#3968). */
export type RecordingReviewFeature = 'recording-candidates' | 'recording-recap';

/** The declined result of a read this step's consent does not cover. */
const declined = Object.freeze({ status: 'consent_required' as const });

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

/**
 * The shared tools for a recording review step. The shared builder decides
 * the list as for every other feature. At execution, only the bound
 * recording's transcript can be read: it is the only data the step's consent
 * covers on either route. Every other offered tool has no handler: a read
 * answers that it is outside consent, a save that it has nothing to act on,
 * and the step continues. The step has no search consent.
 */
export function prepareRecordingReviewTools(input: {
  readonly feature: RecordingReviewFeature;
  readonly toolCalling: boolean;
  readonly data: AiFeatureLocalData;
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
  const offer = offerConversationTools({
    feature: input.feature,
    model: { toolCalling: input.toolCalling },
    searchConsent: [],
  });
  const tools = offer.select([
    scopedTranscriptRead(
      createSelectedRecordingTranscriptTool(
        data,
        registry,
        { sourceId, isCurrent: input.recording.current },
        input.recording.isCurrent,
      ),
      registry,
      sourceId,
    ),
  ]);
  return {
    offer,
    tools,
    declaredResultTools: unboundToolResults(offer, tools, {
      outsideConsent: () => true,
    }),
  };
}
