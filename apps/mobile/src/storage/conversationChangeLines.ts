import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import { conversationChangeUndoMs } from './conversationChangeExpiry';
import { publishConversationChanges } from './conversationChangeEvents';
import type {
  ConversationChangeCopy,
  ConversationChangeItem,
} from './conversationChangeItems';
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
  readonly undoFailed: boolean;
  /** The added or changed item, for "보기". */
  readonly opens?: { readonly kind: string; readonly id: string };
  /** What was removed, only while the removal can be undone. */
  readonly removedText?: string;
};

const now = () => Date.now();
const expired = (at: number) => at - conversationChangeUndoMs;

/** Writes one status line. Without a result the line says that nothing changed. */
export async function writeChangeLine(
  tx: SqlExecutor,
  source: ConversationChangeSource,
  position: number,
  change: Pick<ProposedConversationChange, 'item' | 'action'>,
  result:
    | {
        readonly id: string;
        readonly kind: string;
        readonly copy?: ConversationChangeCopy;
      }
    | undefined,
) {
  await tx.execute(
    `INSERT OR IGNORE INTO conversation_changes
       (id, session_id, request_id, position, item, action, state, item_kind, item_id, changed_at, undoable, copy_json)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      `${source.requestId}:${position}`,
      source.sessionId,
      source.requestId,
      position,
      change.item,
      change.action,
      result ? 'done' : 'failed',
      result?.kind ?? null,
      result?.id ?? null,
      now(),
      result ? 1 : 0,
      result?.copy ? JSON.stringify(result.copy) : null,
    ],
  );
}

/** Lists, lookups and open screens read the changed items again. */
export function announceConversationChange(
  database: SqlDatabase,
  removed: readonly string[],
) {
  notifyCommittedAgentMemoryVisibility(database);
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
    `SELECT id, request_id, item, action, state, item_kind, item_id, undoable, undo_failed, changed_at,
       CASE WHEN action = 'forget' THEN json_extract(copy_json, '$.text') END AS removed
     FROM conversation_changes
     WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY position`,
    [JSON.stringify(requestIds)],
  );
  const shown = new Map<string, ConversationChange[]>();
  for (const row of rows) {
    const undoable = row.undoable === 1 && Number(row.changed_at) > expired(at);
    const request = String(row.request_id);
    const lines = shown.get(request) ?? [];
    shown.set(request, lines);
    lines.push({
      id: String(row.id),
      item: row.item as ConversationChange['item'],
      action: row.action as ConversationChange['action'],
      state: row.state as ConversationChange['state'],
      undoable,
      undoFailed: undoable && row.undo_failed === 1,
      ...(row.state === 'done' &&
        row.action !== 'forget' &&
        row.item_id !== null && {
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
      `SELECT request_id, item_kind, item_id,
         (undoable = 1 AND changed_at > ?) AS open
       FROM conversation_changes WHERE id = ?`,
      [expired(now()), id],
    );
    const row = rows[0];
    if (!row) return false;
    requestId = String(row.request_id);
    removed.push(String(row.item_id));
    if (row.item_kind === 'bookmark') {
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
    announceConversationChange(database, removed);
  } catch {
    await database
      .execute(
        'UPDATE conversation_changes SET undo_failed = 1 WHERE id = ? AND undoable = 1',
        [id],
      )
      .catch(() => undefined);
  }
  if (requestId) publishConversationChanges(requestId);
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
