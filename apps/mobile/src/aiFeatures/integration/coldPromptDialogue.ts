import type { HistoricalDialogueParent } from '../../storage/protectedPromptHistory';
import { isObject } from '../../ragConversation/taskHistory';
import { priorDialogue } from '../../ragConversation/priorDialogue';
import { stableJson } from './evidenceUtils';
import {
  remoteDialogueGuard,
  remoteDialogueOwner,
} from './remoteDialogueGuard';
import { sessionBlockReader } from '../../carriedSummary/sessionBlock';
import type { MultiAgentWorkflowOptions } from '@orot/agent-runtime';
import type { ConversationColdResumeDescriptor } from '../../storage/conversationColdResumeDescriptor';
import type { AiFeatureLocalData } from './localData';

export function parseColdDialogueParents(
  value: unknown,
): readonly HistoricalDialogueParent[] | undefined {
  if (
    !Array.isArray(value) ||
    value.some(
      item =>
        !item ||
        typeof item !== 'object' ||
        Object.keys(item).some(key => key !== 'id' && key !== 'createdAt') ||
        typeof item.id !== 'string' ||
        !item.id ||
        typeof item.createdAt !== 'string' ||
        !Number.isFinite(Date.parse(item.createdAt)) ||
        new Date(item.createdAt).toISOString() !== item.createdAt,
    ) ||
    new Set(value.map(item => item.id)).size !== value.length
  )
    return;
  return value.map(({ id, createdAt }) => ({ id, createdAt }));
}

/** The request itself names the app session that it continues in: it finishes
 * with the turns and the block of the session it was asked in. */
export const coldSessionLease = ({
  manifest: { sessionId, sessionVersion, requestId },
}: Pick<ConversationColdResumeDescriptor, 'manifest'>) => ({
  id: sessionId,
  version: sessionVersion,
  requestId,
});

/** Refresh selected window metadata independently of whether history was measured.
 * Protected session text is read again under the restored execution rights. */
export async function withColdSelectedContext<T>(
  options: MultiAgentWorkflowOptions<T>,
  {
    data,
    lease: session,
    option,
  }: {
    data: AiFeatureLocalData;
    lease: ReturnType<typeof coldSessionLease>;
    option: Parameters<typeof sessionBlockReader>[0]['option'];
  },
): Promise<MultiAgentWorkflowOptions<T>> {
  const sessionContext = sessionBlockReader({
    storage: await data.openConversationArtifactStorage?.(),
    session,
    execution: options.execution,
    option,
  });
  return {
    ...options,
    conversationWindowTokens: option?.contextWindowTokens,
    ...(sessionContext ? { sessionContext } : {}),
  };
}

export type ColdDialogueCurrent = (
  signal: AbortSignal,
  parents?: readonly HistoricalDialogueParent[],
) => Promise<boolean>;

export async function createColdPromptDialogueGuard(
  completion: unknown,
  data: AiFeatureLocalData,
  lease: { id: string; version: number; requestId?: string },
  invocation?: {
    selected: Parameters<typeof remoteDialogueOwner>[0];
    context: import('@orot/model-runtime').JsonObject;
  },
) {
  if (
    !completion ||
    typeof completion !== 'object' ||
    !('version' in completion)
  )
    throw new Error('Cold dialogue contract unavailable.');
  const context = invocation?.context;
  const summary = isObject(context) ? context.priorDialogueSummary : undefined;
  if (
    completion.version !== 3 &&
    ('remoteDialogue' in completion || summary !== undefined)
  )
    throw new Error('Unexpected remote dialogue scope.');
  if (completion.version === 1) {
    if ('historicalDialogueParents' in completion)
      throw new Error('Unsupported legacy dialogue scope.');
    return;
  }
  const parents =
    'historicalDialogueParents' in completion &&
    parseColdDialogueParents(completion.historicalDialogueParents);
  if (
    (completion.version !== 2 && completion.version !== 3) ||
    !parents ||
    !('priorDialogue' in completion) ||
    !Array.isArray(completion.priorDialogue) ||
    (completion.version === 2 &&
      completion.priorDialogue.length !== parents.length) ||
    !('historySources' in completion) ||
    !Array.isArray(completion.historySources) ||
    completion.historySources.length ||
    !data.openConversationArtifactStorage
  )
    throw new Error('Cold dialogue scope is unsupported.');
  const storage = await data.openConversationArtifactStorage();
  let remote: ReturnType<typeof remoteDialogueGuard> | undefined;
  if (completion.version === 3) {
    const proof = 'remoteDialogue' in completion && completion.remoteDialogue;
    const owner =
      invocation && (await remoteDialogueOwner(invocation.selected));
    if (
      !owner ||
      !isObject(proof) ||
      typeof proof.generation !== 'string' ||
      typeof proof.digest !== 'string' ||
      typeof proof.covered !== 'number' ||
      !Number.isSafeInteger(proof.covered) ||
      proof.covered < 0 ||
      proof.covered + completion.priorDialogue.length !== parents.length ||
      (proof.covered
        ? typeof summary !== 'string' || !summary
        : summary !== undefined) ||
      stableJson(priorDialogue(context)) !==
        stableJson(completion.priorDialogue)
    )
      throw new Error('Cold remote dialogue no longer matches the invocation.');
    const { generation, covered, digest } = proof;
    remote = remoteDialogueGuard(
      storage,
      lease,
      owner,
      { generation, covered, digest },
      parents,
      typeof summary === 'string' ? summary : undefined,
    );
  }
  // The resume descriptor/checkpoint owner provides the exact durable lease.
  // No source definitions or old aliases are reintroduced for prompt-only text.
  const current: ColdDialogueCurrent = async (signal, expected) =>
    (!expected ||
      (expected.length === parents.length &&
        expected.every(
          (row, index) =>
            row.id === parents[index]!.id &&
            row.createdAt === parents[index]!.createdAt,
        ))) &&
    (remote
      ? remote(signal)
      : storage.protectedPromptHistoryIsCurrent(
          lease.id,
          lease.version,
          parents,
          signal,
        ));
  return current;
}
