import type { ExecutionConsentPort } from '@orot/agent-runtime';
import { watchOverseasRowRefusal } from '../../agent/execution/overseasTransferRefusal';
import type { ConversationSessionOptions } from '../../ragConversation/conversationSessionTypes';
import type { RagConversationOutcome } from '../../ragConversation/outcome';

type Cold = NonNullable<ConversationSessionOptions['coldResume']>;

const named = (
  outcome: RagConversationOutcome,
  rowOnly: boolean,
): RagConversationOutcome =>
  rowOnly && outcome.status === 'failure' && outcome.kind === 'consent_required'
    ? { ...outcome, kind: 'overseas_transfer_unselected' }
    : outcome;

/** A turn that ended for a missing consent names the overseas transfer row when that
 * row was all that was missing. New and continued turns use the same port. */
export function nameOverseasRowRefusal(consent: ExecutionConsentPort) {
  return {
    send:
      <Args extends unknown[]>(
        send: (...args: Args) => Promise<RagConversationOutcome>,
      ) =>
      async (...args: Args) => {
        const { value, rowOnly } = await watchOverseasRowRefusal(consent, () =>
          send(...args),
        );
        return named(value, rowOnly);
      },
    resume:
      (resume: Cold['resume']): Cold['resume'] =>
      async (...args) => {
        const { value, rowOnly } = await watchOverseasRowRefusal(consent, () =>
          resume(...args),
        );
        if (value.status !== 'completed') return value;
        return { ...value, outcome: named(value.outcome, rowOnly) };
      },
  };
}
