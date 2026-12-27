import {
  isExactStandingAuthoredMemorySentence,
  standingAuthoredMemoryIsCurrent,
  type StandingAuthoredMemoryApproval,
} from './standingAuthoredMemoryApproval';
import { exactAuthoredMemorySentence } from './authoredMemorySelection';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';
import {
  insertConversationHistoryNote,
  requireUnchangedHistoryEntry,
  setupConversationHistoryReceipts,
} from './conversationHistoryReceipts';
import {
  additionalHistoryOperation,
  insertHistoryOperationReceipt,
} from './conversationHistoryOperationReceipt';
import { commitConversationActionRecovery } from './commitConversationActionRecovery';
import { validAuthoredMemoryTerminal } from './conversationAuthoredMemoryTerminal';
import { validateConversationHistorySource } from './conversationHistorySource';
import {
  bindConversationActionReceipt,
  readConversationActionIdentity,
  type ConversationActionIdentity,
} from './conversationActionReceipt';
import {
  localConversationMemoryIdPrefix,
  isLocalConversationMemoryId,
  type SqlDatabase,
} from '@orot/storage';
import {
  conversationHistoryIntent,
  legacyConversationHistoryIntent,
  isEligibleConversationMemorySource,
} from '../manualHistory/conversationHistoryIntent';

export interface ConversationHistorySave {
  readonly requestId: string;
  readonly sessionId: string;
  readonly sessionVersion: number;
  readonly question: string;
  /** Only the local composer command can opt into this non-evidence lane. */
  readonly localOnly?: true;
  /** Optional foreground/owner fence checked inside the transaction before commit. */
  readonly current?: () => boolean;
  readonly operation?: ConversationActionIdentity;
  readonly authoredTerminal?: ConversationActionIdentity;
  readonly standingApproval?: StandingAuthoredMemoryApproval;
  readonly approvedCurrentSentence?: {
    readonly statement: string;
    readonly current: () => boolean;
  };
  /** Host-validated user selection; never copied directly from a model grant. */
  readonly approvedSource?: {
    readonly requestId: string;
    readonly text: string;
    /** A fresh app-only consent grant for one exact protected prior original. */
    readonly protectedPrior?: {
      readonly createdAt: string;
      readonly current: () => boolean;
    };
  };
}

/** A history entry and its request receipt commit together, never in a read-only tool.
 * The durable receipt survives history deletion so a stale retry cannot resurrect it.
 */
export async function saveConversationHealthHistory(
  database: SqlDatabase,
  input: ConversationHistorySave,
  signal: AbortSignal,
): Promise<string> {
  const details =
    input.approvedCurrentSentence?.statement ??
    input.approvedSource?.text ??
    (input.localOnly
      ? conversationHistoryIntent(input.question)
      : legacyConversationHistoryIntent(input.question));
  const prior = input.approvedSource?.protectedPrior;
  const exact = input.standingApproval
    ? isExactStandingAuthoredMemorySentence
    : exactAuthoredMemorySentence;
  if (
    (prior &&
      (!input.operation ||
        !validAuthoredMemoryTerminal(input.operation) ||
        !input.localOnly ||
        input.requestId === input.approvedSource?.requestId ||
        !prior.current())) ||
    (input.standingApproval && !input.authoredTerminal) ||
    (input.authoredTerminal &&
      (!input.localOnly ||
        !input.approvedCurrentSentence ||
        input.operation ||
        !validAuthoredMemoryTerminal(input.authoredTerminal))) ||
    (input.localOnly && !prior && (input.approvedSource || input.operation)) ||
    (input.approvedCurrentSentence &&
      (!input.localOnly ||
        !input.approvedCurrentSentence.current() ||
        !exact(input.question, details))) ||
    !details ||
    !isEligibleConversationMemorySource(details)
  )
    throw new Error('An explicit history save command is required.');
  let result = '';
  let replaced = false;
  await database.transaction(async tx => {
    const standingCurrent = () =>
      standingAuthoredMemoryIsCurrent(
        tx,
        input.question,
        details,
        input.standingApproval,
      );
    if (
      signal.aborted ||
      input.current?.() === false ||
      (input.standingApproval && !(await standingCurrent()))
    )
      throw new Error('History save cancelled.');
    await validateConversationHistorySource(tx, input, details);
    await setupConversationHistoryReceipts(tx);
    // New local-only prior notes use a single terminal operation, not a legacy continuation.
    const additional = prior
      ? undefined
      : await additionalHistoryOperation(tx, input);
    const receipt = additional
      ? { rows: additional.existing ? [{ entry_id: additional.id }] : [] }
      : await tx.execute(
          'SELECT entry_id FROM conversation_history_receipts WHERE request_id = ? AND session_id = ?',
          [input.requestId, input.sessionId],
        );
    if (input.authoredTerminal) {
      await bindConversationActionReceipt(
        tx,
        {
          ...input.authoredTerminal,
          requestId: input.requestId,
          sessionId: input.sessionId,
          sessionVersion: input.sessionVersion,
          sourceRequestId: input.requestId,
          authoredTerminal: true,
        },
        receipt.rows.length > 0,
      );
    }
    if (input.operation && !additional) {
      await bindConversationActionReceipt(
        tx,
        {
          ...input.operation,
          requestId: input.requestId,
          sessionId: input.sessionId,
          sessionVersion: input.sessionVersion,
          sourceRequestId: input.approvedSource?.requestId ?? input.requestId,
        },
        receipt.rows.length > 0,
      );
    }
    if (receipt.rows.length) {
      if (
        input.localOnly &&
        !input.authoredTerminal &&
        (
          await readConversationActionIdentity(
            tx,
            input.requestId,
            input.sessionId,
          )
        )?.startsWith('[[')
      )
        throw new Error(
          'Previously saved memory belongs to another operation.',
        );
      const id = String(receipt.rows[0].entry_id);
      if (Boolean(input.localOnly) !== isLocalConversationMemoryId(id))
        throw new Error('Previously saved memory belongs to another boundary.');
      await requireUnchangedHistoryEntry(tx, id, details);
      if (input.authoredTerminal || prior) {
        await validateConversationHistorySource(tx, input, details);
        if (input.standingApproval && !(await standingCurrent()))
          throw new Error('History save cancelled.');
        if (
          signal.aborted ||
          input.standingApproval?.current() === false ||
          (prior ? !prior.current() : !input.approvedCurrentSentence?.current())
        )
          throw new Error('History save cancelled.');
        tx.commit();
      }
      result = id;
      return;
    }
    const id =
      additional?.id ??
      (input.localOnly
        ? localConversationMemoryIdPrefix
        : 'conversation-history:') + input.requestId;
    replaced = await insertConversationHistoryNote(tx, id, details);
    if (additional) await insertHistoryOperationReceipt(tx, input, id);
    else
      await tx.execute(
        'INSERT INTO conversation_history_receipts VALUES (?, ?, ?, ?)',
        [
          input.requestId,
          input.sessionId,
          id,
          input.approvedSource?.requestId ?? input.requestId,
        ],
      );
    if (!prior) await commitConversationActionRecovery(tx, input, id);
    if (input.localOnly || prior)
      await validateConversationHistorySource(tx, input, details);
    if (
      signal.aborted ||
      input.current?.() === false ||
      (input.standingApproval && !(await standingCurrent())) ||
      signal.aborted ||
      input.standingApproval?.current() === false ||
      prior?.current() === false ||
      input.approvedCurrentSentence?.current() === false
    )
      throw new Error('History save cancelled.');
    // A protected local-only write neither publishes after cancellation nor leaves
    // a window between its final exact user-source validation and COMMIT.
    if (input.localOnly || prior || input.current) tx.commit();
    result = id;
  });
  if (replaced) notifyCommittedAgentMemoryVisibility(database);
  return result;
}
