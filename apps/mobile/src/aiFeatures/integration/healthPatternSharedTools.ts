import {
  isWithinLocalDays,
  type EvidenceBatch,
  type EvidenceLocalDays,
  type EvidenceSearchTool,
} from '@orot/agent-runtime';
import { appDataReads } from '../../conversationTools/appDataReads';
import {
  offerConversationTools,
  type ConversationToolOffer,
} from '../../conversationTools/conversationToolOffer';
import type { DeclaredResultTool } from '../../conversationTools/declaredToolResults';
import { unboundToolResults } from '../../conversationTools/offeredToolCompletion';
import { dateKey } from '../../healthEvidence/healthContext/calendarDate';
import type { HealthContextWindow } from '../../healthEvidence/healthContext/types';
import { validateHealthContextWindow } from '../../healthEvidence/healthContext/window';
import { conversationGeneratedTools } from './conversationGeneratedTools';
import { inheritConversationReadOperation } from './conversationReadOperation';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { undatedEntriesLeftOut } from './evidenceSnapshot';
import { toolsFor } from './featureServiceExecution';
import type { AiFeatureLocalData } from './localData';
import { privateEvidenceRagForTurn } from './privateEvidenceRag';

/** Whether the model can call tools is all the list depends on; where it runs
 * never reaches this builder. */
type SelectedModel = {
  readonly provider: {
    readonly id?: string;
    readonly capabilities: { readonly toolCalling?: boolean };
  };
  readonly remoteProcessing?: boolean;
};

export interface HealthPatternTools {
  readonly offer: ConversationToolOffer;
  readonly tools: readonly EvidenceSearchTool[];
  /** The other offered tools, each with the result it declares. */
  readonly declaredResultTools: readonly DeclaredResultTool[];
  readonly holdRecords?: AiFeatureLocalData['holdRecords'];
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
      },
      searchConsent: [],
    });
    const tools = offer.select([
      ...toolsFor(undefined, data, registry, 6, true, 'rag'),
      ...conversationGeneratedTools(data, registry, undefined).tools,
    ]);
    return {
      offer,
      tools: tools.map(datedReads),
      declaredResultTools: unboundToolResults(offer, tools),
      holdRecords: data.holdRecords,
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

/** The shared reads place an entry with a date and no time by that date. Any
 * other entry without a time is left out here, because one such entry would end
 * the whole answer at the period check. Only one without a date is called undated. */
function datedReads(tool: EvidenceSearchTool): EvidenceSearchTool {
  return {
    ...tool,
    async search(request, runtime) {
      if (request.allowedScope.timeRange && savedResultReads.has(tool.id))
        return outsidePeriod(tool, request);
      const batch = await tool.search(request, runtime);
      const { timeRange, localDays } = request.allowedScope;
      if ('status' in batch || !timeRange) return batch;
      const items = batch.items.filter(
        item =>
          item.effectiveTime !== null ||
          isWithinLocalDays(item.effectiveDate, localDays),
      );
      if (items.length === batch.items.length) return batch;
      const undated = batch.items.some(
        item => item.effectiveTime === null && !item.effectiveDate,
      );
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
            gaps: undated
              ? [...new Set([...coverage.gaps, undatedEntriesLeftOut])]
              : coverage.gaps,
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

/** The calendar days of the selected period in its own time zone. A first or
 * last day that the period covers only in part is one of them. */
export function healthPatternLocalDays(
  window: HealthContextWindow,
): EvidenceLocalDays {
  const { from, to, formatter } = validateHealthContextWindow(window);
  // The end is not part of the period, so a period that ends at midnight does
  // not take the day that starts there.
  return Object.freeze({
    first: dateKey(formatter, from),
    last: dateKey(formatter, Math.max(from, to - 1)),
  });
}
