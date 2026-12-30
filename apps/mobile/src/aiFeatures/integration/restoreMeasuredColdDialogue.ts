import type { JsonObject } from '@orot/model-runtime';
import type { ColdRagCompletion } from './coldRagCompletion';
import {
  parseColdDialogueParents,
  createColdPromptDialogueGuard,
} from './coldPromptDialogue';
import { remoteDialogueOwner } from './remoteDialogueGuard';
import {
  projectPromptTurns,
  conversationRetentionHistoryOptions,
  type FreshConversationHistory,
} from './freshConversationDialogue';
import { createMeasuredConversationHistoryOwner } from './measuredConversationHistory';
import {
  measuredContextOwner,
  measuredDialogueContext,
} from '../../ragConversation/conversationMeasuredContext';
import type { AiFeatureLocalData } from './localData';
import type { LocalEvidenceReferenceRegistry } from './evidenceRegistry';
import { stableJson } from './evidenceUtils';

type Selected = Parameters<typeof remoteDialogueOwner>[0];
type Execution = Parameters<
  typeof createMeasuredConversationHistoryOwner
>[0]['execution'];

/** Reconstruct selected dialogue from the current committed prefix and exact
 * protected verbatim tail, never the stored provider journal input. The original
 * invocation context remains immutable. */
export async function restoreMeasuredColdDialogue(input: {
  completion: unknown;
  context: JsonObject;
  data: AiFeatureLocalData;
  registry: LocalEvidenceReferenceRegistry;
  selected: Selected;
  lease: { id: string; version: number; requestId: string };
  signal: AbortSignal;
}) {
  const { data, registry, selected, lease, signal, context } = input;
  const completion = input.completion as ColdRagCompletion;
  const windows = [
    selected.option?.contextWindowTokens,
    selected.provider.capabilities.contextWindowTokens,
  ].filter((value): value is number => value !== undefined);
  if (completion?.measuredDialogue !== true) return undefined;
  const proof = completion.remoteDialogue;
  const parents = parseColdDialogueParents(
    completion.historicalDialogueParents,
  );
  const storage = await data.openConversationArtifactStorage?.();
  const route = await remoteDialogueOwner(selected);
  const summary = completion.priorDialogueSummary;
  if (
    completion.version !== 3 ||
    !proof ||
    !parents ||
    !storage ||
    !route ||
    !windows.length ||
    windows.some(value => !Number.isSafeInteger(value) || value <= 0) ||
    typeof proof.covered !== 'number' ||
    !Number.isSafeInteger(proof.covered) ||
    proof.covered < 0 ||
    proof.covered > parents.length ||
    (proof.covered > 0
      ? typeof summary !== 'string' || !summary
      : summary !== undefined)
  )
    throw new Error('Cold measured dialogue unavailable.');
  const tail = parents.slice(proof.covered);
  const rows = await storage.readProtectedPromptHistory(
    lease.id,
    lease.version,
    tail.map(({ id }) => id),
    signal,
    false,
  );
  if (
    !rows ||
    stableJson(rows.map(({ id, createdAt }) => ({ id, createdAt }))) !==
      stableJson(tail)
  )
    throw new Error('Cold measured dialogue changed.');
  const projected = projectPromptTurns({ registry }, rows);
  if (
    stableJson(projected.priorTurns) !== stableJson(completion.priorDialogue) ||
    stableJson(projected.reports) !== stableJson(completion.priorUserReports)
  )
    throw new Error('Cold measured dialogue projection changed.');
  let history: FreshConversationHistory = {
    ...projected,
    historicalDialogueParents: parents,
    remoteDialogue: proof,
    priorDialogueSummary: summary,
    omitted: completion.priorDialogueOmitted === true,
    // Absent in older captures: do not invent a notice for quiet closures.
    noticeOmitted: completion.priorDialogueNoticeOmitted === true,
    excludedQuestions: [],
  };
  const current = await createColdPromptDialogueGuard(completion, data, lease, {
    selected,
    context: measuredDialogueContext(context, history) as JsonObject,
  });
  if (!current || !(await current(signal, parents)))
    throw new Error('Cold measured dialogue owner changed.');
  history = {
    ...history,
    dialogueOwnerIsCurrent: () => current(signal, parents),
  };
  return {
    current: () => history,
    currentGuard: async (active: AbortSignal, expected?: typeof parents) =>
      !active.aborted &&
      (!expected ||
        stableJson(expected) ===
          stableJson(history.historicalDialogueParents)) &&
      history.dialogueOwnerIsCurrent!(),
    workflow(execution: Execution) {
      const conversationHistorySizing = measuredContextOwner(
        context,
        createMeasuredConversationHistoryOwner({
          request: {
            data: {
              ...data,
              openConversationArtifactStorage: async () => storage,
            },
            registry,
            session: lease,
            signal,
            messages: [],
          },
          selected,
          execution,
          owner: route,
          window: Math.min(...windows),
          current: () => history,
          accept(value) {
            history = value;
          },
        }),
        true,
      );
      return {
        conversationHistorySizing,
        conversationWindowTokens: selected.option?.contextWindowTokens,
      };
    },
    completion() {
      return {
        ...completion,
        ...conversationRetentionHistoryOptions(history),
        ...(history.remoteDialogue
          ? { remoteDialogue: history.remoteDialogue }
          : {}),
        priorDialogueSummary: history.priorDialogueSummary,
        priorDialogueNoticeOmitted: history.noticeOmitted === true,
        historySources: history.sources,
      };
    },
  };
}
