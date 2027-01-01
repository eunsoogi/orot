import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import {
  conversationChangeUndoMs,
  undoTimeOver,
} from './conversationChangeExpiry';
import { cleanUpConversationMealPhotos } from './conversationMealPhotoCleanup';
import { changeLimitLineKind } from './conversationChangeLimitLine';
import { removedMeals } from './conversationChangeMeals';
import {
  publishChangedRecord,
  publishConversationChanges,
} from './conversationChangeEvents';
import type {
  ConversationChangeCopy,
  ConversationChangeItem,
} from './conversationChangeItems';
import type { FixedItem } from './conversationChangeFixed';
import type { ConversationChangeSource } from './conversationChangeSources';
import { restoreConversationItem } from './conversationChangeRestore';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';
import { notifyLocalSourceDeleted } from './localDataClearEvents';

/** One status line of an answer. */
export type ConversationChange = {
  readonly id: string;
  readonly item: 'memory' | 'record';
  readonly action: 'save' | 'change' | 'forget';
  readonly state: 'done' | 'failed' | 'undone';
  readonly undoable: boolean;
  readonly limitReached?: true;
  /** The last undo failed. When the change is no longer undoable, the undo came
   * too late, and the line says only that. */
  readonly undoFailed: boolean;
  /** Why nothing was changed, when the app knows more than that it failed. */
  readonly reason?: FixedItem['reason'] | 'unclear';
  /** The added or changed item, or the recording or document that stays as it
   * is, for "보기". Without an ID it opens the list of them. */
  readonly opens?: { readonly kind: string; readonly id?: string };
  /** What was removed, only while the removal can be undone. */
  readonly removedText?: string;
  /** Its time to be taken back is over. */
  readonly expired?: true;
};

/** What a change did, or why it was not carried out. */
type LineResult =
  | {
      readonly reason?: undefined;
      readonly id: string;
      readonly kind: string;
      readonly copy?: ConversationChangeCopy;
    }
  | FixedItem
  | { readonly reason: 'unclear'; readonly id?: undefined };

const now = () => Date.now();
const expired = (at: number) => at - conversationChangeUndoMs;
/** `undo_failed` of an undo that can be tried again, and of one that cannot. */
const failedForNow = 1;
const failedForGood = 2;

/** Writes one status line. Without a result the line says that it failed. */
export async function writeChangeLine(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  position: number,
  change: Pick<ProposedConversationChange, 'item' | 'action'>,
  result?: LineResult,
) {
  const done = result && result.reason === undefined ? result : undefined;
  await tx.execute(
    `INSERT OR IGNORE INTO conversation_changes
       (id, session_id, request_id, position, item, action, state, reason, item_kind, item_id, changed_at, undoable, copy_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `${source.requestId}:${position}`,
      source.sessionId,
      source.requestId,
      position,
      change.item,
      change.action,
      done ? 'done' : 'failed',
      result?.reason ?? null,
      done?.kind ?? null,
      result?.id ?? null,
      now(),
      done ? 1 : 0,
      done?.copy ? JSON.stringify(done.copy) : null,
    ],
  );
}

/** Lists, lookups and open screens read the changed items again. */
export function announceConversationChange(
  database: SqlDatabase,
  removed: readonly string[],
  kinds: Iterable<string>,
) {
  notifyCommittedAgentMemoryVisibility(database);
  for (const kind of kinds) publishChangedRecord(kind);
  if (removed.length)
    notifyLocalSourceDeleted('local', new Set(removed), {
      fromConversation: true,
    });
}

/** The status lines of these answers, each in the order of its changes. */
export async function readConversationChanges(
  sql: SqlExecutor,
  requestIds: readonly string[],
  at: number = now(),
): Promise<ReadonlyMap<string, readonly ConversationChange[]>> {
  const { rows } = await sql.execute(
    `SELECT id, request_id, item, action, state, reason, item_kind, item_id, undoable, undo_failed, changed_at,
       CASE WHEN action = 'forget' AND undoable = 1 AND changed_at > ? THEN json_extract(copy_json, '$.text') END AS removed
     FROM conversation_changes
     WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY position`,
    [expired(at), JSON.stringify(requestIds)],
  );
  const gone = await removedMeals(sql, rows);
  const shown = new Map<string, ConversationChange[]>();
  for (const row of rows) {
    const late = Number(row.changed_at) <= expired(at);
    const over = row.undoable === undoTimeOver || (row.undoable === 1 && late);
    const undoable = row.undoable === 1 && !late;
    const tooLate = row.undo_failed === failedForGood;
    const reason = row.reason as NonNullable<ConversationChange['reason']>;
    const request = String(row.request_id);
    const lines = shown.get(request) ?? [];
    shown.set(request, lines);
    lines.push({
      id: String(row.id),
      item: row.item as ConversationChange['item'],
      action: row.action as ConversationChange['action'],
      state: row.state as ConversationChange['state'],
      undoable,
      ...(row.item_kind === changeLimitLineKind && {
        limitReached: true as const,
      }),
      undoFailed: tooLate || (undoable && row.undo_failed === failedForNow),
      ...(over && { expired: true as const }),
      ...(reason && { reason }),
      ...((reason === 'recording' || reason === 'document') && {
        opens: {
          kind: reason,
          ...(row.item_id !== null && { id: String(row.item_id) }),
        },
      }),
      ...(row.state === 'done' &&
        !tooLate &&
        row.action !== 'forget' &&
        row.item_id !== null &&
        !gone.has(row.item_id) && {
          opens: { kind: String(row.item_kind), id: String(row.item_id) },
        }),
      ...(undoable &&
        typeof row.removed === 'string' && { removedText: row.removed }),
    });
  }
  return shown;
}

/** Takes one change back at once. Returns whether it was taken back. */
export async function undoConversationChange(
  database: SqlDatabase,
  id: string,
  /** Removes a kept answer or report, which has its own store. */
  removeBookmark?: (memoryId: string) => Promise<boolean>,
): Promise<boolean> {
  let requestId: string | undefined;
  let done = false;
  const removed: string[] = [];
  try {
    const { rows } = await database.execute(
      `SELECT request_id, action, item_kind, item_id,
         (undoable = 1 AND changed_at > ?) AS open
       FROM conversation_changes WHERE id = ?`,
      [expired(now()), id],
    );
    const row = rows[0];
    if (!row) return false;
    requestId = String(row.request_id);
    removed.push(String(row.item_id));
    if (row.item_kind === 'bookmark' && row.action === 'save') {
      if (row.open !== 1 || !(await removeBookmark?.(String(row.item_id))))
        throw new Error('The kept answer could not be removed.');
      await settleUndo(database, id);
    } else
      await database.transaction(async tx => {
        const { rows: open } = await tx.execute(
          'SELECT action, item_kind, item_id, copy_json FROM conversation_changes WHERE id = ? AND undoable = 1 AND changed_at > ?',
          [id, expired(now())],
        );
        const change = open[0];
        if (!change) throw new Error('This change can no longer be undone.');
        const lines = await linesOf(tx, String(change.item_id));
        const restored = await restoreConversationItem(tx, {
          action: change.action as ConversationChange['action'],
          kind: change.item_kind as ConversationChangeItem['kind'],
          id: String(change.item_id),
          ...(typeof change.copy_json === 'string' && {
            copy: JSON.parse(change.copy_json) as ConversationChangeCopy,
          }),
        });
        if (restored) await pointLines(tx, lines, restored);
        await settleUndo(tx, id);
      });
    done = true;
    announceConversationChange(database, removed, [String(row.item_kind)]);
  } catch {
    await database
      .execute(
        `UPDATE conversation_changes SET
           undo_failed = CASE WHEN undoable = 1 AND changed_at > ?2 THEN ${failedForNow} ELSE ${failedForGood} END,
           copy_json = CASE WHEN undoable = 1 AND changed_at > ?2 THEN copy_json END,
           undoable = CASE WHEN changed_at > ?2 THEN undoable ELSE 0 END
         WHERE id = ?1 AND state = 'done'`,
        [id, expired(now())],
      )
      .catch(() => undefined);
  }
  if (requestId) publishConversationChanges(requestId);
  if (!done) await cleanUpConversationMealPhotos(database);
  return done;
}

/** The earlier lines about one item, which gets another ID when its text does. */
export async function linesOf(tx: SqlExecutor, itemId: string) {
  const { rows } = await tx.execute(
    'SELECT id FROM conversation_changes WHERE item_id = ?',
    [itemId],
  );
  return JSON.stringify(rows.map(row => row.id));
}
export const pointLines = (tx: SqlExecutor, lines: string, itemId: string) =>
  tx.execute(
    'UPDATE conversation_changes SET item_id = ? WHERE id IN (SELECT value FROM json_each(?))',
    [itemId, lines],
  );

const settleUndo = (sql: SqlExecutor, id: string) =>
  sql.execute(
    "UPDATE conversation_changes SET state = 'undone', undoable = 0, undo_failed = 0, copy_json = NULL WHERE id = ?",
    [id],
  );
