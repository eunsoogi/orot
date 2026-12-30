import type { ColdDialogueCurrent } from './coldPromptDialogue';
import type { JsonObject } from '@orot/model-runtime';
import type { LocalActionTool } from '@orot/agent-runtime';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import {
  readColdRagCompletion,
  type ColdRagCompletion,
} from './coldRagCompletion';
import { stableJson } from './evidenceUtils';
import {
  projectPromptTurns,
  type FreshConversationHistory,
} from './freshConversationDialogue';
import { prepareConversationMutation } from './prepareConversationMutation';

type Mutation = Parameters<typeof prepareConversationMutation>[1];

/** Persist only the allowlisted action contract, never a live authorization grant. */
export function coldActionContracts(actions: readonly LocalActionTool[] = []) {
  return actions.map(({ id, version, description, inputSchema }) => ({
    id,
    version,
    description,
    inputSchema,
  }));
}

/** Recreate never-dispatched action capabilities after a model-authorization pause.
 * Pending/committed mutations remain blocked by the runtime. A later action still
 * validates its exact user-authored source and asks for a fresh decision. The saves
 * come from the builder of a sent turn, with the hook that confirms them.
 */
export async function restoreColdConversationActions(
  input: {
    descriptor: ConversationColdResumeDescriptor;
    signal: AbortSignal;
    dialogueCurrent?: ColdDialogueCurrent;
    currentHistory?: () => FreshConversationHistory;
    literatureOnly?: boolean;
  } & Pick<
    Mutation,
    | 'baseExecution'
    | 'readFacts'
    | 'selected'
    | 'data'
    | 'registry'
    | 'observer'
  >,
) {
  const { descriptor: d, observer, data, registry, signal } = input;
  const original = d.reconstruction.invocation as JsonObject;
  const contracts = original.actions;
  if (
    contracts === undefined ||
    (Array.isArray(contracts) && contracts.length === 0)
  )
    return {
      execution: input.baseExecution,
      dispose() {},
      saved: () => 'not_attempted' as const,
      kept: () => undefined,
    };
  if (
    !Array.isArray(contracts) ||
    original.photo !== null ||
    observer?.retentionRequestId !== d.manifest.requestId ||
    observer.retentionSession?.id !== d.manifest.sessionId ||
    observer.retentionSession.version !== d.manifest.sessionVersion
  )
    throw new Error('Cold action ownership changed.');
  const completion = await readColdRagCompletion(
    d.reconstruction,
    registry,
    signal,
    input.dialogueCurrent,
  );
  const mutation = await prepareConversationMutation(signal, {
    baseExecution: input.baseExecution,
    readFacts: input.readFacts,
    photo: undefined,
    photoEvidence: undefined,
    selected: input.selected,
    data,
    registry,
    observer,
    question: d.request,
    history:
      input.currentHistory?.() ?? (await savedHistory(input, completion)),
    currentHistory: input.currentHistory,
    remoteMemory:
      input.literatureOnly !== true && (completion.entryContext ?? true),
  });
  const { execution } = mutation;
  if (
    signal.aborted ||
    mutation.missingTarget ||
    !('actions' in execution) ||
    stableJson(coldActionContracts(execution.actions)) !== stableJson(contracts)
  ) {
    mutation.disposeAnswerMemory();
    throw new Error('Cold action contract changed.');
  }
  return {
    execution,
    dispose: mutation.disposeAnswerMemory,
    saved: mutation.memorySaved,
    kept: mutation.keptMemory,
  };
}

/** The dialogue of the saved question. Its own messages are read again, because
 * only a message that is still stored word for word can be remembered. */
async function savedHistory(
  {
    descriptor: { manifest },
    data,
    registry,
    signal,
  }: Parameters<typeof restoreColdConversationActions>[0],
  completion: ColdRagCompletion,
): Promise<FreshConversationHistory> {
  const parents = completion.historicalDialogueParents;
  const storage =
    parents?.length && (await data.openConversationArtifactStorage?.());
  const turns = storage
    ? await storage.readProtectedPromptHistory(
        manifest.sessionId,
        manifest.sessionVersion,
        parents!.map(({ id }) => id),
        signal,
        false,
      )
    : undefined;
  return {
    messages: [],
    references: completion.historySources,
    sources: completion.historySources,
    reports: [...completion.priorUserReports],
    priorTurns: [...completion.priorDialogue],
    omitted: completion.priorDialogueOmitted === true,
    excludedQuestions: [],
    historicalDialogueParents: parents,
    ...(turns
      ? {
          protectedAuthoredSources: projectPromptTurns({ registry }, turns)
            .protectedAuthoredSources,
        }
      : {}),
  };
}
