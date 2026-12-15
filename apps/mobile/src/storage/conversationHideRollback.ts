import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import type { ConversationRequestHideOperation } from './conversationRequestAdmission';
import { fenceConversationRequest } from './conversationRequestFence';

type Original = Readonly<{
  requestId: string;
  sessionId: string;
  version: number;
  createdAt: string;
  generation: number;
}>;
const rollbacks = new WeakMap<
  ConversationRequestHideOperation,
  {
    readonly database: SqlDatabase;
    readonly original: Original;
  }
>();

/** Called only from a rejected Hide that reached the exact active request inside SQLite. */
export function rememberConversationHideRollback(
  operation: ConversationRequestHideOperation,
  database: SqlDatabase,
  original: Original,
) {
  rollbacks.set(operation, { database, original });
}

async function isExactRequest(
  tx: SqlExecutor,
  original: Original,
  status: 'active' | 'completed',
) {
  const found = await tx.execute(
    `SELECT r.id FROM conversation_requests r
     JOIN conversation_artifact_sessions s ON s.id=r.session_id AND s.version=r.session_version
     JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
     WHERE r.id=? AND r.session_id=? AND r.session_version=? AND r.created_at=?
       AND r.status=? AND s.hidden=0 AND g.generation=?
       AND (?='active' OR EXISTS (
         SELECT 1 FROM conversation_completions c
         WHERE c.request_id=r.id AND c.session_id=r.session_id AND c.message_id=r.id
       ))
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)`,
    [
      original.requestId,
      original.sessionId,
      original.version,
      original.createdAt,
      status,
      original.generation,
      status,
    ],
  );
  return found.rows.length === 1;
}

/** Spend only the exact rollback. Reproof failure is not a grant and never
 * migrates, reactivates or cleans up a successor database. */
export function takeConversationHideRollback(
  database: SqlDatabase,
  operation: ConversationRequestHideOperation,
) {
  const value = rollbacks.get(operation);
  if (!value || value.database !== database) return;
  rollbacks.delete(operation);
  const { original } = value;
  let claimed = false;
  let retired = false;
  const review = async (signal: AbortSignal, current: () => boolean) => {
    const isCurrent = () => !signal.aborted && current() && !signal.aborted;
    if (claimed || retired || !isCurrent()) return false;
    let confirmed = false;
    await database.transaction(async tx => {
      confirmed =
        isCurrent() &&
        (await isExactRequest(tx, original, 'active')) &&
        isCurrent();
    });
    return confirmed && isCurrent() && !claimed && !retired;
  };
  return {
    requestId: original.requestId,
    review,
    async reviewCompleted(signal: AbortSignal, current: () => boolean) {
      const live = () => !signal.aborted && current() && !signal.aborted;
      if (claimed || retired || !live()) return false;
      let confirmed = false;
      await database.transaction(async tx => {
        confirmed =
          live() && (await isExactRequest(tx, original, 'completed')) && live();
      });
      if (!confirmed || !live() || claimed || retired) return false;
      claimed = true;
      return true;
    },
    async claim(signal: AbortSignal, current: () => boolean) {
      if (!(await review(signal, current)) || claimed || retired) return false;
      claimed = true;
      return true;
    },
    async abandon() {
      if (retired) return false;
      retired = true;
      return abandonOriginalHideRequest(database, original);
    },
  };
}

/** Dispose only a known original when a scoped Hide cannot offer recovery. */
export async function abandonOriginalHideRequest(
  database: SqlDatabase,
  original: Original,
) {
  let erased = false;
  await database.transaction(async tx => {
    if (!(await isExactRequest(tx, original, 'active'))) return;
    await fenceConversationRequest(
      tx,
      original.requestId,
      original.sessionId,
      original.version,
      'cancelled',
    );
    erased = true;
  });
  return erased;
}
