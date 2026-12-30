import type {
  EvidenceBatch,
  MultiAgentWorkflowOptions,
} from '@orot/agent-runtime';
import type { JsonObject } from '@orot/model-runtime';
import type { ColdRagInput } from './restoreColdRagInvocation';
import { captureColdRagConversationState } from './coldRagConversationState';
import type { createConversationToolBundle } from '../../conversationTools/conversationToolBundle';
import type { readColdConversationSearch } from './coldConversationSearch';
type State = Parameters<typeof captureColdRagConversationState>[0];
export function coldRestoredStateCapture({
  input,
  registry,
  tracker,
  external,
  scope,
  bundle,
  options,
  publicSearch,
}: Pick<State, 'registry' | 'tracker' | 'external'> & {
  input: ColdRagInput;
  scope: Pick<State, 'sessionId' | 'operationRunId'>;
  bundle: ReturnType<typeof createConversationToolBundle>;
  options: MultiAgentWorkflowOptions<unknown>;
  publicSearch: ReturnType<typeof readColdConversationSearch>;
}) {
  return async (
    batches: readonly EvidenceBatch[],
    dialogue?: State['dialogue'],
  ): Promise<JsonObject> => ({
    ...(await captureColdRagConversationState({
      registry,
      tracker,
      external,
      ...scope,
      knownCallIds: await input.readKnownCallIds(),
      batches,
      researchPaging: bundle.generated.researchPagingSnapshot?.(
        scope.operationRunId,
      ),
      artifactPaging: bundle.generated.artifactPagingSnapshot?.(),
      options,
      origin: input.observer,
      dialogue,
      signal: input.signal,
    })),
    ...(publicSearch ? { publicSearch: { ...publicSearch } } : {}),
  });
}
