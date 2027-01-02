import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ProposedConversationChange } from '../memory/conversationChangeText';
import { changeLimitLineKind } from './conversationChangeLimitLine';
import { removedMeals } from './conversationChangeMeals';
import { publishChangedRecord } from './conversationChangeEvents';
import type { FixedItem } from './conversationChangeFixed';
import type { ConversationChangeSource } from './conversationChangeSources';
import { notifyCommittedAgentMemoryVisibility } from './agentMemoryVisibilityEvents';
import { notifyLocalSourceDeleted } from './localDataClearEvents';

/** One status line of an answer. */
export type ConversationChange = {
  readonly id: string;
  readonly item: 'memory' | 'record';
  readonly action: 'save' | 'change' | 'forget';
  readonly state: 'done' | 'failed';
  readonly limitReached?: true;
  /** Why nothing was changed, when the app knows more than that it failed. */
  readonly reason?: FixedItem['reason'] | 'unclear';
  /** The added or changed item, or the recording or document that stays as it
   * is, for "보기". Without an ID it opens the list of them. */
  readonly opens?: { readonly kind: string; readonly id?: string };
};

/** What a change did, or why it was not carried out. */
type LineResult =
  | {
      readonly reason?: undefined;
      readonly id: string;
      readonly kind: string;
    }
  | FixedItem
  | { readonly reason: 'unclear'; readonly id?: undefined };

const now = () => Date.now();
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
       (id, session_id, request_id, position, item, action, state, reason, item_kind, item_id, changed_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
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
): Promise<ReadonlyMap<string, readonly ConversationChange[]>> {
  const { rows } = await sql.execute(
    `SELECT id, request_id, item, action, state, reason, item_kind, item_id
     FROM conversation_changes
     WHERE request_id IN (SELECT value FROM json_each(?)) ORDER BY position`,
    [JSON.stringify(requestIds)],
  );
  const gone = await removedMeals(sql, rows);
  const shown = new Map<string, ConversationChange[]>();
  for (const row of rows) {
    const reason = row.reason as NonNullable<ConversationChange['reason']>;
    const request = String(row.request_id);
    const lines = shown.get(request) ?? [];
    shown.set(request, lines);
    lines.push({
      id: String(row.id),
      item: row.item as ConversationChange['item'],
      action: row.action as ConversationChange['action'],
      state: row.state as ConversationChange['state'],
      ...(row.item_kind === changeLimitLineKind && {
        limitReached: true as const,
      }),
      ...(reason && { reason }),
      ...((reason === 'recording' || reason === 'document') && {
        opens: {
          kind: reason,
          ...(row.item_id !== null && { id: String(row.item_id) }),
        },
      }),
      ...(row.state === 'done' &&
        row.action !== 'forget' &&
        row.item_id !== null &&
        !gone.has(row.item_id) && {
          opens: { kind: String(row.item_kind), id: String(row.item_id) },
        }),
    });
  }
  return shown;
}

/** The earlier lines about one item, which gets another ID when its text does. */
export async function linesOf(tx: SqlExecutor, itemId: string) {
  const { rows } = await tx.execute(
    "SELECT id FROM conversation_changes WHERE item_id = ? AND action <> 'forget'",
    [itemId],
  );
  return JSON.stringify(rows.map(row => row.id));
}
export const pointLines = (tx: SqlExecutor, lines: string, itemId: string) =>
  tx.execute(
    'UPDATE conversation_changes SET item_id = ? WHERE id IN (SELECT value FROM json_each(?))',
    [itemId, lines],
  );
