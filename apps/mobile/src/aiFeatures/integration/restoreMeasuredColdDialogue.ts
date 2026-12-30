import type { JsonObject } from '@orot/model-runtime';
import type { ColdRagCompletion } from './coldRagCompletion';
import {
  parseColdDialogueParents,
  assertColdPromptDialogue,
} from './coldPromptDialogue';
import { remoteDialogueOwner } from './remoteDialogueOwner';
import { eligiblePromptTurnDigest } from '../../storage/conversationPromptTurns';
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

type Selected = Parameters<typeof remoteDialogueOwner>[0];
type Execution = Parameters<
  typeof createMeasuredConversationHistoryOwner
>[0]['execution'];

/** Reconstruct the dialogue that the request read when it was asked, from its
 * own saved copy. The original invocation context remains immutable. */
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
  if (tail.length !== completion.priorDialogue.length)
    throw new Error('Cold measured dialogue unavailable.');
  // The stored turns only name the exact text again, so that a longer summary
  // can still be kept for later requests while they are unchanged.
  const stored = new Map(
    (
      await storage.readEligiblePromptSession(
        lease.id,
        lease.version,
        signal,
        lease.requestId,
      )
    )?.map(turn => [turn.id, turn]),
  );
  const rows = tail.map((parent, index) => {
    const turn = { ...parent, ...completion.priorDialogue[index]! };
    const same = stored.get(parent.id);
    return same &&
      registry.redactText(same.question) === turn.question &&
      registry.redactText(same.answer) === turn.answer
      ? same
      : { ...turn, digest: eligiblePromptTurnDigest(turn) };
  });
  const projected = projectPromptTurns({ registry }, rows);
  let history: FreshConversationHistory = {
    ...projected,
    historicalDialogueParents: parents,
    remoteDialogue: proof,
    admittedDialogue: {
      generation: proof.generation,
      turns: rows,
      ...(summary
        ? {
            covered: {
              summary,
              prefix: parents.slice(0, proof.covered).map(parent => ({
                ...parent,
                digest: stored.get(parent.id)?.digest ?? '',
              })),
            },
          }
        : {}),
      ...(!summary && completion.priorDialogueOmitted
        ? { cut: true as const }
        : {}),
    },
    priorDialogueSummary: summary,
    omitted: completion.priorDialogueOmitted === true,
    // Absent in older captures: do not invent a notice for quiet closures.
    noticeOmitted: completion.priorDialogueNoticeOmitted === true,
    excludedQuestions: [],
  };
  await assertColdPromptDialogue(completion, {
    data,
    lease,
    selected,
    context: measuredDialogueContext(context, history) as JsonObject,
  });
  return {
    current: () => history,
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
