import type { EvidenceSearchTool } from '@orot/agent-runtime';
import { isOnDeviceAppDataSelection } from '../../agent/execution/appDataModelAllowlist';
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
      tools: offer.select([
        ...toolsFor(undefined, data, registry, 6, true, 'rag'),
        ...conversationGeneratedTools(data, registry, undefined).tools,
      ]),
    };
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
