import type { SqlDatabase, SqlExecutor, SqlTransaction } from '@orot/storage';
import { asksToRemember } from '../manualHistory/asksToRemember';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import {
  admitConversationChange,
  withAskedStatement,
} from './conversationChangeAdmission';
import { expireConversationChanges } from './conversationChangeExpiry';
import { publishConversationChanges } from './conversationChangeEvents';
import {
  announceConversationChange,
  linesOf,
  pointLines,
  writeChangeLine,
} from './conversationChangeLines';
import { setupConversationChanges } from './conversationChangeSchema';
import {
  requireChangeSource,
  type ConversationChangeSource,
} from './conversationChangeSources';
import {
  changeConversationItem,
  insertConversationItem,
  removeConversationItem,
} from './conversationChangeWrites';
import { readsConversationMemorySwitch } from './conversationMemorySwitch';

const maxChanges = 8;

/** The start of the app creates these tables. A database that was opened without
 * it gets them here, once. */
async function requireTables(database: SqlDatabase) {
  const { rows } = await database.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'conversation_changes'",
  );
  if (!rows.length) await database.transaction(setupConversationChanges);
}

/** What became of one proposal. `nothing` needs no status line. */
export type ConversationChangeResult = 'done' | 'failed' | 'nothing';

/** Carries out what the model proposed in a finished answer or on a call. It
 * sends nothing and never fails the answer: a change that cannot be stored
 * leaves a line that says so. */
export async function applyConversationChanges(
  database: SqlDatabase,
  source: ConversationChangeSource,
  proposed: readonly ProposedConversationChange[],
): Promise<readonly ConversationChangeResult[]> {
  await requireTables(database);
  // Each finished answer is also a moment to remove what is over seven days old.
  await expireConversationChanges(database);
  const asked = asksToRemember(source.question);
  const changes = (
    asked ? withAskedStatement(source.question, proposed) : proposed
  ).slice(0, maxChanges);
  if (!changes.length) return [];
  const first = await nextPosition(database, source.requestId);
  // An answer is stored once, and a repeated call must not save again. A voice
  // call adds its changes one after the other.
  if (first && !source.call) return [];
  const results: ConversationChangeResult[] = [];
  let removed = false;
  // A message that only points at an item means one item.
  let pointed = false;
  for (const [index, change] of changes.entries()) {
    const line = { source, position: first + index, change, asked, pointed };
    try {
      let done: Awaited<ReturnType<typeof carryOut>> | undefined;
      await database.transaction(async tx => {
        done = await carryOut(tx, line);
      });
      results.push(done!.result);
      removed ||= done!.removed;
      pointed ||= done!.pointed === true;
    } catch {
      // The transaction left the stored items as they were. Say so in the row.
      results.push('failed');
      await database
        .transaction(async tx => {
          await requireChangeSource(tx, source);
          await writeChangeLine(tx, source, line.position, change, undefined);
        })
        .catch(() => undefined);
    }
  }
  if (results.some(result => result !== 'nothing')) {
    announceConversationChange(database, removed);
    publishConversationChanges(source.requestId);
  }
  return results;
}

async function carryOut(
  tx: SqlTransaction,
  {
    source,
    position,
    change,
    asked,
    pointed,
  }: {
    readonly source: ConversationChangeSource;
    readonly position: number;
    readonly change: ProposedConversationChange;
    readonly asked: boolean;
    readonly pointed: boolean;
  },
): Promise<{
  result: ConversationChangeResult;
  removed: boolean;
  pointed?: boolean;
}> {
  await requireChangeSource(tx, source);
  const automaticAllowed =
    asked || (await readsConversationMemorySwitch(tx)) === 'on';
  const admitted = await admitConversationChange(
    tx,
    source,
    change,
    automaticAllowed,
  );
  if (admitted.status === 'nothing')
    return { result: 'nothing', removed: false };
  if (admitted.status === 'refused' || (admitted.pointed && pointed)) {
    // Nobody asked for it, so there is nothing that was not done.
    if (change.action === 'save' && !asked)
      return { result: 'nothing', removed: false };
    await writeChangeLine(tx, source, position, change, undefined);
    return { result: 'failed', removed: false };
  }
  const { action, target, text, origin } = admitted;
  const item = target?.item ?? change.item;
  const at = new Date().toISOString();
  const write = (result: Parameters<typeof writeChangeLine>[4]) =>
    writeChangeLine(tx, source, position, { item, action }, result);
  if (!target)
    await write({
      id: await insertConversationItem(tx, {
        item,
        text,
        source: origin,
        at,
        automatic: !asked,
      }),
      kind: 'manual_history',
    });
  else if (action === 'change') {
    const earlier = await linesOf(tx, target.id);
    const next = await changeConversationItem(tx, target, text, origin, at);
    await pointLines(tx, earlier, next.id);
    await write({ ...next, kind: target.kind });
  } else {
    const copy = await removeConversationItem(tx, target, at);
    await write({ id: target.id, kind: target.kind, copy });
  }
  // Leave no gap between the last owner check of a call and the commit.
  if (source.call) await requireChangeSource(tx, source);
  return {
    result: 'done',
    removed: Boolean(target),
    pointed: admitted.pointed,
  };
}

async function nextPosition(sql: SqlExecutor, requestId: string) {
  const { rows } = await sql.execute(
    'SELECT COALESCE(MAX(position), -1) + 1 AS next FROM conversation_changes WHERE request_id = ?',
    [requestId],
  );
  return Number(rows[0]?.next ?? 0);
}

/** Records a change that another save path already committed, such as a kept
 * answer or report. */
export async function recordConversationChange(
  database: SqlDatabase,
  source: Pick<ConversationChangeSource, 'requestId' | 'sessionId'>,
  change: Pick<ProposedConversationChange, 'item' | 'action'>,
  result: { readonly id: string; readonly kind: string } | undefined,
) {
  await requireTables(database);
  await database.transaction(async tx => {
    // A removal clears the identity, so this one is still kept.
    const { rows: held } = await tx.execute(
      "SELECT 1 FROM conversation_changes WHERE item_id = ? AND state = 'done' LIMIT 1",
      [result?.id ?? null],
    );
    if (held.length) return;
    await writeChangeLine(
      tx,
      { ...source, question: '' },
      await nextPosition(tx, source.requestId),
      change,
      result,
    );
  });
  publishConversationChanges(source.requestId);
}
