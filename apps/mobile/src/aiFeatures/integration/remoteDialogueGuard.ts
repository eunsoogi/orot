import { savedHistoryReceipt } from '../../providers/selection/savedSelectionRecord';
import type { HistoricalDialogueParent } from '../../storage/protectedPromptHistory';
import type { PromptPrefixEntry } from '../../storage/conversationPromptTurns';
import { settingsConsentCredential } from '../../agent/execution/settingsConsentCredential';
import { conversationContextRouteKey } from './conversationContextRoute';
import type { createConversationContextPorts } from './conversationContextPorts';
import { fingerprint } from './evidenceUtils';

type Binding = Parameters<typeof createConversationContextPorts>[0];
type Selected = Parameters<typeof conversationContextRouteKey>[0];
export type RemoteDialogueProof = {
  generation: string;
  covered: number;
  digest: string;
};

/** One owner for every model: the saved choice and its credential. */
export async function remoteDialogueOwner(
  selected: Selected,
): Promise<{ routeKey: string; isCurrent: () => boolean } | undefined> {
  // A legacy selection can still run through the original protected reader
  // and its consent gate. An unreadable epoch can never grant a checkpoint.
  const credential = await settingsConsentCredential(
    selected.provider.id,
  ).catch(() => null);
  const routeKey = await conversationContextRouteKey(
    selected,
    async () => credential,
  );
  const choice = savedHistoryReceipt(selected.selection);
  if (routeKey && credential)
    return {
      routeKey,
      isCurrent: () =>
        credential.isCurrent() && (!choice || choice.isCurrent()),
    };
}

export function remoteDialogueProof(
  generation: string,
  prefix: readonly PromptPrefixEntry[],
  turns: readonly PromptPrefixEntry[],
): RemoteDialogueProof {
  return {
    generation,
    covered: prefix.length,
    digest: fingerprint(
      [...prefix, ...turns].map(({ id, createdAt, digest }) => [
        id,
        createdAt,
        digest,
      ]),
    ),
  };
}

/** Reprove the invocation at dispatch and on cold restore. Never reclaim a
 * route or regenerate a summary while restoring an already authorized input. */
export function remoteDialogueGuard(
  storage: Binding['storage'],
  /** With `requestId`, the turns of the app session it was asked in. */
  session: Binding['session'] & { readonly requestId?: string },
  owner: NonNullable<Awaited<ReturnType<typeof remoteDialogueOwner>>>,
  proof: RemoteDialogueProof,
  parents: readonly HistoricalDialogueParent[],
  summary?: string,
) {
  const { id, version, requestId } = session;
  const route = { sessionId: id, version, routeKey: owner.routeKey };
  return async (signal: AbortSignal) => {
    if (signal.aborted || !owner.isCurrent()) return false;
    let entries: readonly PromptPrefixEntry[];
    if (proof.covered) {
      const read = await storage.readPromptCheckpoint(
        id,
        version,
        owner.routeKey,
        signal,
        requestId,
      );
      if (
        read.status !== 'current' ||
        read.payloadKind !== 'local_summary' ||
        read.payload !== summary ||
        read.prefix.count !== proof.covered
      )
        return false;
      entries = [...read.prefix.entries, ...read.tail];
    } else {
      if (summary !== undefined) return false;
      const turns = await storage.readEligiblePromptSession(
        id,
        version,
        signal,
        requestId,
      );
      if (!turns) return false;
      // A declined summary can leave only a suffix. An append after the
      // admitted dialogue need not invalidate the in-flight request.
      const start = parents.length
        ? turns.findIndex(turn => turn.id === parents[0]!.id)
        : 0;
      if (start < 0) return false;
      entries = turns.slice(start);
    }
    const admitted = entries.slice(0, parents.length);
    return (
      parents.every(
        (parent, i) =>
          parent.id === admitted[i]?.id &&
          parent.createdAt === admitted[i]?.createdAt,
      ) &&
      remoteDialogueProof(proof.generation, [], admitted).digest ===
        proof.digest &&
      (await storage.promptRouteIsCurrent(route, proof.generation)) &&
      !signal.aborted &&
      owner.isCurrent()
    );
  };
}
