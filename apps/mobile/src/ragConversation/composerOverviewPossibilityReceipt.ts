import type { OverviewPossibilityReceipt } from '../conversationTools/overviewPossibilityToolSource';
import {
  bindLocalEncounterProtection,
  bindSentRequestProtection,
} from '../encounterReview/localEncounterProtection';
import { conversationExecutionNative } from './conversationExecutionNative';
import type { DisplayMessage } from './conversationDisplayMessage';

type Lease = Readonly<{ id: string; version: number }>;

function visiblePossibilitySelection(
  messages: readonly DisplayMessage[] | undefined,
) {
  if (!messages) return;
  const row = messages
    .slice()
    .reverse()
    .find(message => message.committedPossibilityOriginal);
  // No mounted stamp after reopening: use only the panel's same-session typed
  // SQL selection. A malformed live marker cannot be treated as absence.
  if (!row) return { kind: 'attached_stored' as const };
  if (!row.retainedTurnId || !row.committedPossibilityCreatedAt) return;
  return {
    kind: 'live' as const,
    stamp: {
      artifactId: row.retainedTurnId,
      createdAt: row.committedPossibilityCreatedAt,
    },
  };
}

/** Freeze only app-owned request identity. Switching roles or replacing the
 * displayed typed completion retires this request even if it later returns. */
export function createComposerOverviewPossibilityReceipt(input: {
  original: readonly DisplayMessage[];
  messages(): readonly DisplayMessage[] | undefined;
  lease(): Lease | null | undefined;
  current(): boolean;
}): OverviewPossibilityReceipt | undefined {
  const lease = input.lease();
  const selection = visiblePossibilitySelection(input.original);
  if (!lease || !selection || !input.current()) return;
  const stamp = selection.kind === 'live' ? selection.stamp : undefined;
  let retired = false;
  const current = () => {
    if (retired) return false;
    const fresh = input.lease();
    const selected = visiblePossibilitySelection(input.messages());
    retired =
      !input.current() ||
      fresh?.id !== lease.id ||
      fresh.version !== lease.version ||
      selected?.kind !== selection.kind ||
      (selection.kind === 'live' &&
        (selected.kind !== 'live' ||
          selected.stamp.artifactId !== selection.stamp.artifactId ||
          selected.stamp.createdAt !== selection.stamp.createdAt));
    return !retired;
  };
  return {
    lease,
    stamp,
    current,
    openProtection() {
      if (!current()) return;
      const native = bindLocalEncounterProtection(
        conversationExecutionNative(),
        bindSentRequestProtection,
      );
      if (!native) return;
      return {
        current,
        confirm: native.protectedDataAvailable,
      };
    },
  };
}

export type ComposerOverviewPossibilityReceipt = NonNullable<
  ReturnType<typeof createComposerOverviewPossibilityReceipt>
>;
