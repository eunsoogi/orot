import type { SqlExecutor } from '@orot/storage';
import type { ConversationChangeSource } from './conversationChangeSources';

/** An informational line with no item to open, change or undo. `item_kind`
 * carries the marker so this works with existing conversation databases. */
export const changeLimitLineKind = 'change_limit_notice';

export const writeChangeLimitLine = (
  tx: SqlExecutor,
  source: ConversationChangeSource,
  position: number,
) =>
  tx.execute(
    `INSERT OR IGNORE INTO conversation_changes
       (id, session_id, request_id, position, item, action, state, item_kind, changed_at)
     VALUES (?, ?, ?, ?, 'memory', 'change', 'failed', ?, ?)`,
    [
      `${source.requestId}:${position}`,
      source.sessionId,
      source.requestId,
      position,
      changeLimitLineKind,
      Date.now(),
    ],
  );
