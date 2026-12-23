import type { EvidenceBatch, EvidenceSearchTool } from '@orot/agent-runtime';
import { isOnDeviceAppDataSelection } from '../../agent/execution/appDataModelAllowlist';
import { appDataReads } from '../../conversationTools/appDataReads';
import {
  offerConversationTools,
  type ConversationToolOffer,
} from '../../conversationTools/conversationToolOffer';
import { conversationReadTargets } from '../../conversationTools/conversationToolRequest';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';
import { conversationGeneratedTools } from './conversationGeneratedTools';
import { inheritConversationReadOperation } from './conversationReadOperation';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { toolsFor } from './featureServiceExecution';
import type { AiFeatureLocalData } from './localData';
import { privateEvidenceRagForTurn } from './privateEvidenceRag';

type SelectedModel = Parameters<typeof isOnDeviceAppDataSelection>[0] & {
  readonly provider: {
    readonly capabilities: { readonly toolCalling?: boolean };
  };
};

export interface HealthPatternTools {
  readonly offer: ConversationToolOffer;
  readonly tools: readonly EvidenceSearchTool[];
}

/** Builds the tool list of one Health Pattern model step. */
export type HealthPatternToolSource = (input: {
  readonly selected: SelectedModel;
  /** The run's own registry; every tool result is revalidated through it. */
  readonly registry: LocalEvidenceReferenceRegistry;
}) => Promise<HealthPatternTools>;

/**
 * Health Pattern Finder takes its tools from the same declarations, builder
 * and handlers as every other AI feature (#3937, #3960). No tool is defined
 * here. Search tools stay unoffered: no existing consent covers this feature
 * and a search recipient, so nothing is sent (principle 5 of #3937).
 * Building the list reads no records; a handler reads only when called.
 */
export function createHealthPatternToolSource(
  loadData: () => Promise<AiFeatureLocalData>,
): HealthPatternToolSource {
  return async ({ selected, registry }) => {
    const local = await loadData();
    // A run-scoped registry must not send its aliases through another owner.
    const data: AiFeatureLocalData = {
      ...local,
      rag: privateEvidenceRagForTurn(local.rag, registry),
    };
    inheritConversationReadOperation(local, data);
    const offer = offerConversationTools({
      feature: 'health-pattern',
      model: {
        toolCalling: selected.provider.capabilities.toolCalling === true,
        onDevice: isOnDeviceAppDataSelection(selected),
      },
      contains: conversationReadTargets(data),
      searchConsent: [],
    });
    return {
      offer,
      tools: offer
        .select([
          ...toolsFor(undefined, data, registry, 6, true, 'rag'),
          ...conversationGeneratedTools(data, registry, undefined).tools,
        ])
        .map(datedReads),
    };
  };
}

/** Saved AI results and their sources are not placed in a period, and their
 * readers refuse one. */
const savedResultReads: ReadonlySet<string> = new Set([
  appDataReads.generated,
  appDataReads.conversation,
  appDataReads.research,
  appDataReads.personalSource,
  appDataReads.memorySource,
]);

/** An offered read answers for the selected period with no entries and a stated
 * gap. It reads nothing, and the refusal must not end the whole answer. */
function outsidePeriod(
  tool: EvidenceSearchTool,
  { allowedScope, resultLimit }: Parameters<EvidenceSearchTool['search']>[0],
): EvidenceBatch {
  return {
    items: [],
    conflicts: [],
    coverage: [
      {
        sourceKind: tool.sourceKind,
        searchedSourceIds: [],
        requestedTimeRange: allowedScope.timeRange,
        gaps: ['saved_results_not_in_requested_period'],
        truncated: false,
        resultLimit,
        returnedCount: 0,
      },
    ],
  };
}

/** An entry without an exact time, such as a document with no confirmed exam
 * date, cannot be placed in the selected period. Leave it out and say so: one
 * such entry must not end the whole answer at the unchanged period check. */
function datedReads(tool: EvidenceSearchTool): EvidenceSearchTool {
  return {
    ...tool,
    async search(request, runtime) {
      if (request.allowedScope.timeRange && savedResultReads.has(tool.id))
        return outsidePeriod(tool, request);
      const batch = await tool.search(request, runtime);
      if ('status' in batch || !request.allowedScope.timeRange) return batch;
      const items = batch.items.filter(item => item.effectiveTime !== null);
      if (items.length === batch.items.length) return batch;
      return {
        ...batch,
        items,
        coverage: batch.coverage.map(coverage => {
          const kept = items.filter(
            item => item.sourceKind === coverage.sourceKind,
          );
          return {
            ...coverage,
            searchedSourceIds: [...new Set(kept.map(item => item.sourceId))],
            returnedCount: kept.length,
            truncated: true,
            gaps: [...coverage.gaps, 'undated_entries_not_in_requested_period'],
          };
        }),
      };
    },
  };
}

/** The selected period as an execution bound: every tool read stays inside it. */
export function healthPatternTimeRange(window: HealthContextWindow) {
  const { from, to } = validateHealthContextWindow(window);
  return Object.freeze({
    fromInclusive: new Date(from).toISOString(),
    toExclusive: new Date(to).toISOString(),
  });
}
