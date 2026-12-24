import type { LocalConversationMemoryScope } from '../storage/ordinaryConversationMemoryEnrollment';
import type { OrdinaryConversationMemoryPort } from './ordinaryConversationMemoryTask';
import { protectedDataReadable } from './conversationAppReturn';
import type { ConversationExecutionAdapter } from './conversationExecutionLease';
import type { RagConversationObserver } from './conversationObserver';

export type OrdinaryMemoryModel = NonNullable<
  RagConversationObserver['templateProposalOwner']
>;

/** Read each independent enrollment before awaiting; a later Settings enable must
 * not retroactively enroll a pending response from an older composer turn. */
export function captureOrdinaryMemoryAdmissions(
  port: OrdinaryConversationMemoryPort,
  scopes: readonly LocalConversationMemoryScope[],
) {
  const admissions = new Map<
    LocalConversationMemoryScope,
    ReturnType<typeof port.capture>
  >();
  for (const scope of scopes) {
    try {
      const pending = port.capture(scope).catch(() => undefined);
      admissions.set(scope, pending);
    } catch {
      /* Optional scope unavailable; never substitute the other grant. */
    }
  }
  return admissions;
}

/** Follows the owner of a request for its one proposed memory. Leaving or
 * locking the app keeps the proposal in memory; every other change of the owner
 * calls `retire`. */
export function followMemoryOwner(
  owner: OrdinaryMemoryModel,
  /** Also true while the app is away. */
  same: () => boolean,
  execution: ConversationExecutionAdapter | undefined,
  retire: () => void,
) {
  let departures = 0;
  const unwatch = owner.watch(reason => {
    if (reason === 'app-left') departures += 1;
    else retire();
  });
  /** Whether the model's choice may be kept in memory. The store is asked only
   * in front of the person; the write checks everything again. */
  async function mayKeep(signal: AbortSignal): Promise<boolean> {
    const before = departures;
    if (!signal.aborted && owner.current()) {
      const proved = await owner.recheck(signal).catch(() => false);
      const left = () => departures !== before || !owner.current();
      if (
        !proved &&
        !left() &&
        (!execution || (await protectedDataReadable(execution))) &&
        !left()
      )
        return false;
    }
    return !signal.aborted && same();
  }
  return { unwatch, mayKeep };
}
