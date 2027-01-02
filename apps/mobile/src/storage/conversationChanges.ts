import { maxConversationChanges } from '../memory/conversationChangeLimit';
import { verifiedStatementFacts } from '../memory/statementFacts';
import type { SqlDatabase, SqlExecutor, SqlTransaction } from '@orot/storage';
import { asksToRemember } from '../manualHistory/asksToRemember';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import { decideConversationChange } from './conversationChangeDecision';
import { writeChangeLimitLine } from './conversationChangeLimitLine';
import {
  withAskedKind,
  withAskedStatement,
} from './conversationChangeDefaults';
import { fixedItem } from './conversationChangeFixed';
import type { ConversationChangeItem } from './conversationChangeItems';
import { cleanUpConversationMealPhotos } from './conversationMealPhotoCleanup';
import { publishConversationChanges } from './conversationChangeEvents';
import {
  announceConversationChange,
  linesOf,
  pointLines,
  writeChangeLine,
} from './conversationChangeLines';
import { requireConversationChangeTables } from './conversationChangeSchema';
import {
  callLost,
  requireStoredSource,
  requireStoredCallSession,
  type ConversationChangeSource,
} from './conversationChangeSources';
import { insertConversationItem } from './conversationChangeWrites';
import {
  changeConversationItem,
  removeConversationItem,
} from './conversationItemWrites';
import { readsConversationMemorySwitch } from './conversationMemorySwitch';

/** `nothing` needs no status line. `unwritten` means its status could not be stored. */
export type ConversationChangeResult =
  'done' | 'failed' | 'nothing' | 'unwritten';

/** Carries out what the model proposed in a finished answer or on a call. It
 * sends nothing and never fails the answer: a change that cannot be stored
 * leaves a line that says so. */
export async function applyConversationChanges(
  database: SqlDatabase,
  source: ConversationChangeSource,
  proposed: readonly ProposedConversationChange[],
): Promise<readonly ConversationChangeResult[]> {
  await requireConversationChangeTables(database);
  const asked = asksToRemember(source.question);
  const candidates = asked
    ? withAskedStatement(source.question, proposed)
    : withAskedKind(source.question, proposed);
  const changes = candidates.slice(0, maxConversationChanges);
  if (!changes.length) return [];
  const first = await nextPosition(database, source.requestId);
  // One answer is stored once; calls add each tool result in turn.
  if (first && !source.call) return [];
  // Prove the complete split before applying the write limit.
  const verified = verifiedStatementFacts(source.question, candidates, asked);
  const results: ConversationChangeResult[] = [];
  const removed: string[] = [];
  const kinds = new Set<string>();
  let pointed = false;
  const completedRemovals = new Set<string>();
  for (const [index, change] of changes.entries()) {
    const target = change.action === 'forget' && change.target;
    const key =
      target &&
      JSON.stringify([change.item, target.evidence?.ids ?? target.words]);
    if (key && completedRemovals.has(key)) {
      results.push('nothing');
      continue;
    }
    const line = {
      source,
      position: first + index,
      change,
      asked,
      pointed,
      fact: verified.get(change),
    };
    try {
      let done: Awaited<ReturnType<typeof carryOut>> | undefined;
      await database.transaction(async tx => {
        done = await carryOut(tx, line);
        if (
          done.result === 'done' &&
          index + 1 === maxConversationChanges &&
          results.every(result => result === 'done')
        )
          await writeChangeLimitLine(tx, source, line.position + 1);
      });
      results.push(done!.result);
      if (key && done!.removed) completedRemovals.add(key);
      if (done!.removed) removed.push(done!.removed.id);
      if (done!.removed) kinds.add(done!.removed.kind);
      pointed ||= done!.pointed === true;
    } catch {
      // The transaction left the stored items as they were. Say so in the row.
      const noted = database.transaction(async tx => {
        await requireStoredSource(tx, source);
        await writeChangeLine(tx, source, line.position, change);
      });
      results.push(
        await noted.then(
          () => 'failed' as const,
          () => 'unwritten' as const,
        ),
      );
    }
  }
  if (results.some(result => result !== 'nothing')) {
    announceConversationChange(database, removed, kinds);
    publishConversationChanges(source.requestId);
  }
  if (kinds.has('meal')) await cleanUpConversationMealPhotos(database);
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
    fact,
  }: {
    readonly source: ConversationChangeSource;
    readonly position: number;
    readonly change: ProposedConversationChange;
    readonly asked: boolean;
    readonly pointed: boolean;
    readonly fact?: string;
  },
): Promise<{
  result: ConversationChangeResult;
  removed?: ConversationChangeItem;
  pointed?: boolean;
}> {
  await requireStoredSource(tx, source);
  const fixed =
    change.action === 'save' ? undefined : await fixedItem(tx, source, change);
  if (fixed) {
    await writeChangeLine(tx, source, position, change, fixed);
    return { result: 'failed' };
  }
  // The person did not ask for it.
  if (change.fixed) return { result: 'nothing' };
  const automaticAllowed =
    asked || (await readsConversationMemorySwitch(tx)) === 'on';
  const admitted = await decideConversationChange(
    tx,
    source,
    change,
    automaticAllowed,
    fact,
  );
  if (admitted.status === 'nothing') return { result: 'nothing' };
  if (admitted.status === 'refused' || (admitted.pointed && pointed)) {
    // Nobody asked for it, so there is nothing that was not done.
    if (change.action === 'save' && !asked) return { result: 'nothing' };
    const unclear = admitted.status === 'admitted' || admitted.unclear;
    const reason = unclear ? ({ reason: 'unclear' } as const) : undefined;
    await writeChangeLine(tx, source, position, change, reason);
    return { result: 'failed' };
  }
  if (callLost(source)) {
    await writeChangeLine(tx, source, position, change);
    return { result: 'failed' };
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
    const asks = { text, said: admitted.said ?? '' };
    const next = await changeConversationItem(tx, target, asks, origin, at);
    if (!next) return { result: 'nothing' };
    await pointLines(tx, earlier, next.id);
    await write(next);
  } else {
    await removeConversationItem(tx, target, at);
    await write({ id: target.id, kind: target.kind });
  }
  // Leave no gap between the last owner check of a call and the commit.
  if (callLost(source)) throw new Error('The call lost this change.');
  return {
    result: 'done',
    ...(target && { removed: target }),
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
  source: Pick<ConversationChangeSource, 'requestId' | 'sessionId'> & {
    readonly sessionVersion?: number;
  },
  change: Pick<ProposedConversationChange, 'item' | 'action'>,
  result: { readonly id: string; readonly kind: string } | undefined,
) {
  await requireConversationChangeTables(database);
  await database.transaction(async tx => {
    if (source.sessionVersion !== undefined)
      await requireStoredCallSession(
        tx,
        source.sessionId,
        source.sessionVersion,
      );
    // A past removal receipt does not mean the bookmark is still kept.
    const { rows: held } = await tx.execute(
      "SELECT 1 FROM conversation_changes WHERE item_id = ? AND state = 'done' AND action <> 'forget' LIMIT 1",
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
