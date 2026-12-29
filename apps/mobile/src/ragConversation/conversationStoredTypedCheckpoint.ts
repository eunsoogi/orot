import type { ConversationRequestAdmission } from '../storage/conversationRequestAdmission';
import type { ConversationTurnRetentionInput } from './conversationTurnRetentionInput';
import { notifyInterruptedTurn } from './notifyInterruptedTurn';

/** The returned composer retains exact unresolved storage retirement; no answer was attempted. */
export class ReturnedTypedRequestRetirementUnresolved extends Error {}

export function createConversationStoredTypedCheckpoint(
  input: ConversationTurnRetentionInput,
) {
  let requestAdmission: ConversationRequestAdmission | undefined;
  let storedAdmission: ConversationRequestAdmission | undefined;
  let authoredCheckpoint: string | undefined;
  let start: Promise<void> | undefined;
  let returned = false;
  let retirement: Promise<boolean> | undefined;
  async function retire() {
    if (!returned) return false;
    if (!start) return true; // No request insert was started by this owner.
    let failed = false;
    await start.catch(() => {
      failed = true;
    });
    if (!retirement) {
      // A rejected call may still have committed. Only the positively owned
      // original storage can prove its permanent identity was never inserted.
      const proof = storedAdmission
        ? input.storage.retireReturnedTypedRequest?.(storedAdmission)
        : failed && !input.restored
          ? input.storage.proveReturnedTypedRequestAbsent?.(
              input.turnId,
              input.sessionId,
              input.sessionVersion ?? 0,
            )
          : undefined;
      if (!proof) return false;
      retirement = proof.catch(() => false);
    }
    const operation = retirement;
    const result = await operation;
    if (!result && retirement === operation) retirement = undefined;
    return result;
  }
  return {
    requestAdmission: () => requestAdmission,
    authoredCheckpoint: () => authoredCheckpoint,
    markReturned() {
      returned = true;
    },
    retire,
    ports: {
      startRequest(
        question: string,
        signal: AbortSignal,
        submittedInput?: import('./conversationSubmittedInput').ConversationSubmittedInput,
      ) {
        start = (async () => {
          if (input.restored)
            throw new Error('An adopted request must not be resubmitted.');
          if (
            !input.storage.startRequest ||
            !input.storage.interruptRequest ||
            signal.aborted ||
            returned
          )
            throw new Error('Conversation request storage is unavailable.');
          await input.storage.startRequest({
            id: input.turnId,
            sessionId: input.sessionId,
            sessionVersion: input.sessionVersion ?? 0,
            question,
            createdAt: input.createdAt,
            ...(submittedInput ? { submittedInput } : {}),
            onCommittedAdmission: receipt => {
              storedAdmission = receipt;
              if (!signal.aborted) requestAdmission = receipt;
            },
          });
          if (signal.aborted) {
            throw new Error('The conversation request was cancelled.');
          }
          authoredCheckpoint = submittedInput ? undefined : question;
        })();
        return start;
      },
      async interruptRequest(
        status: 'cancelled' | 'interrupted',
        reason?: import('./conversationExecutionLease').ConversationRecoveryReason,
      ) {
        if (returned) {
          if (!(await retire()))
            throw new ReturnedTypedRequestRetirementUnresolved(
              'Returned conversation request could not be retired.',
            );
          return;
        }
        if (!input.storage.interruptRequest)
          throw new Error('Conversation request storage is unavailable.');
        await input.storage.interruptRequest(
          input.turnId,
          input.sessionId,
          input.sessionVersion ?? 0,
          status,
          reason,
        );
        await notifyInterruptedTurn(input, status, reason);
      },
    },
  };
}
