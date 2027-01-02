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
import {
  conversationChangeBatch,
  type ConversationChangeBatch,
} from './conversationChangeBatch';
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

type ChangeLine = {
  readonly source: ConversationChangeSource;
  position: number;
  readonly change: ProposedConversationChange;
  readonly asked: boolean;
  readonly pointed: boolean;
  readonly fact?: string;
  readonly batch: ConversationChangeBatch;
};

/** Carries out what the model proposed in a finished answer or on a call. */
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
  if (first && !source.call) return [];
  const verified = verifiedStatementFacts(source.question, candidates, asked);
  const results: ConversationChangeResult[] = [];
  const removed: string[] = [];
  const kinds = new Set<string>();
  let pointed = false;
  const batch =
    source.call?.batch ?? conversationChangeBatch(source.question, changes);
  for (const [index, change] of changes.entries()) {
    if (batch.limitReached()) {
      results.push('nothing');
      continue;
    }
    const line: ChangeLine = {
      source,
      position: first + index,
      change,
      asked,
      pointed,
      fact: verified.get(change),
      batch,
    };
    let done: Awaited<ReturnType<typeof carryOut>> | undefined;
    let notified = false;
    try {
      await database.transaction(async tx => {
        if (source.call)
          line.position = await nextPosition(tx, source.requestId);
        done = await carryOut(tx, line);
        if (done.result === 'done') {
          notified = batch.reserveDone(done.removed);
          if (notified)
            await writeChangeLimitLine(tx, source, line.position + 1);
        }
      });
      results.push(done!.result);
      if (done!.removed) {
        removed.push(done!.removed.id);
        kinds.add(done!.removed.kind);
      }
      pointed ||= done!.pointed === true;
    } catch {
      if (done?.result === 'done') batch.revertDone(done.removed, notified);
      const noted = database.transaction(async tx => {
        await requireStoredSource(tx, source);
        const pos = source.call
          ? await nextPosition(tx, source.requestId)
          : line.position;
        await writeChangeLine(tx, source, pos, change);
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
  line: ChangeLine,
): Promise<{
  result: ConversationChangeResult;
  removed?: ConversationChangeItem;
  pointed?: boolean;
}> {
  const { source, position, change, asked, pointed, fact, batch } = line;
  await requireStoredSource(tx, source);
  if (batch.limitReached() || batch.repeated(change))
    return { result: 'nothing' };
  const fixed =
    change.action === 'save' ? undefined : await fixedItem(tx, source, change);
  if (fixed) {
    await writeChangeLine(tx, source, position, change, fixed);
    return { result: 'failed' };
  }
  if (change.fixed) return { result: 'nothing' };
  const automaticAllowed =
    asked || (await readsConversationMemorySwitch(tx)) === 'on';
  const admitted = await decideConversationChange(
    tx,
    source,
    change,
    automaticAllowed,
    fact,
    batch,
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
  const item = target?.item ?? admitted.item ?? change.item;
  const at = new Date().toISOString();
  const write = (result: Parameters<typeof writeChangeLine>[4]) =>
    writeChangeLine(tx, source, position, { item, action }, result);
  if (!target) {
    const entry = { item, text, source: origin, at, automatic: !asked };
    await write({
      id: await insertConversationItem(tx, entry),
      kind: 'manual_history',
    });
  } else if (action === 'change') {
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
