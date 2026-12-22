import { captureConversationSources } from './captureConversationSources';
import { requireNonPhotoSources } from '../../conversationTools/conversationArtifactSources';
import type {
  EvidenceReference,
  EvidenceSearchTool,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import type { ConversationToolContext } from '../../conversationTools/conversationToolContext';
import {
  offerConversationTools,
  type ConversationToolOffer,
} from '../../conversationTools/conversationToolOffer';
import { describeConversationToolRequest } from '../../conversationTools/conversationToolRequest';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { operationRunId } from './featureRunIdentity';
import type { AiFeatureLocalData } from './localData';
import type { requireSelectedAi } from './provider';
import { createResearchInputTracker } from './researchInputTracker';

type Selected = ReturnType<typeof requireSelectedAi>;
type Execution = ReturnType<
  ReturnType<typeof createConversationToolBundle>['prepareExecution']
>;

/** The tools of one photo or file turn and the typed turn's execution
 * identity that authorizes their results for the selected recipient. */
export interface ConversationMediaTools {
  readonly capture: (
    refs: readonly EvidenceReference[],
    signal: AbortSignal,
  ) => Promise<MediaSources>;
  readonly offer: ConversationToolOffer;
  readonly tools: readonly EvidenceSearchTool[];
  /** Offered tools this turn cannot run, each with its declared result. */
  readonly declaredResultTools?: MultiAgentWorkflowOptions['declaredResultTools'];
  readonly execution: Execution['execution'];
  readonly consent: MultiAgentWorkflowOptions['consent'];
  readonly revalidateEvidence: Execution['revalidateEvidence'];
}

export type MediaSources = ReturnType<typeof requireNonPhotoSources>;
export type ConversationMediaToolSource = (input: {
  readonly selected: Selected;
  readonly signal: AbortSignal;
  /** Whether the selected photo or file port can continue a turn after a
   * tool call without sending the original again. Without it the model
   * counts as unable to call tools for this port only. */
  readonly toolTurns: boolean;
}) => Promise<ConversationMediaTools | null>;

/** The request a photo or file turn describes: a finalized question the user
 * wrote in the composer. Nothing else in the turn adds a fact. */
const mediaTurnObserver: ConversationToolContext = Object.freeze({
  inputOrigin: 'composer',
});

/**
 * A photo or file turn gets its tools from the same bundle, builder and
 * execution options as a typed turn with the same model and consent (#3937,
 * #3970). No tool is defined here. Building the list reads no records; a
 * handler reads only when the model calls it. Search tools stay unoffered:
 * this turn has no consent-checked search plan, so no query leaves the app.
 */
export function createConversationMediaToolSource(deps: {
  readonly loadLocalData: () => Promise<AiFeatureLocalData>;
  readonly registry: LocalEvidenceReferenceRegistry;
  readonly consent: MultiAgentWorkflowOptions['consent'];
  readonly createOperationRunId?: () => string;
}): ConversationMediaToolSource {
  return async ({ selected, signal, toolTurns }) => {
    // A typed turn can run its read tools for a model without native tool
    // calls; a photo or file port has no such route. Without tool turns the
    // port takes no tools, nothing is read, and its request stays the plain one.
    if (!toolTurns || signal.aborted) return null;
    const data = await deps.loadLocalData();
    if (signal.aborted) return null;
    const bundle = createConversationToolBundle({
      data,
      registry: deps.registry,
      observer: mediaTurnObserver,
      researchInputs: createResearchInputTracker(deps.registry, data),
      publicSearchSucceeded: false,
      selected,
    });
    const offer = offerConversationTools(
      describeConversationToolRequest({
        observer: mediaTurnObserver,
        selected,
        ...bundle.readFacts,
      }),
    );
    const prepared = bundle.prepareExecution({
      selected,
      operationRunId: (deps.createOperationRunId ?? operationRunId)(),
      consent: deps.consent,
    });
    return {
      async capture(refs, owner) {
        const { sources } = await captureConversationSources(
          refs,
          deps.registry,
          owner,
        );
        const local = requireNonPhotoSources(sources);
        if (
          local.some(
            source => source.reference.sourceKind === 'external_medical',
          ) ||
          local.length !== refs.length
        )
          throw new Error('Media citation cannot be retained.');
        return local;
      },
      offer,
      tools: prepared.tools,
      declaredResultTools: prepared.declaredResultTools,
      execution: prepared.execution,
      consent: prepared.consent,
      revalidateEvidence: prepared.revalidateEvidence,
    };
  };
}
