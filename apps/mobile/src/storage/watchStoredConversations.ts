import type { SqlDatabase } from '@orot/storage';
import { listableConversationSession } from './conversationSessionList';
import { awaitIndependentReadSettlement } from './protectedReadEpoch';
import { captureIndependentReadRevision } from './protectedReadRevision';

export type StoredConversationId = {
  readonly id: string;
  readonly version: number;
};

/** Report shown conversations that were hidden or deleted, once. A committed
 * write only wakes the check; the stored rows decide. A check that cannot run
 * reports nothing, because a locked device removes nothing. */
export function createStoredConversationWatch(
  database: SqlDatabase,
  isCurrentDatabase: (owner: SqlDatabase) => boolean = () => false,
) {
  return (
    shown: readonly StoredConversationId[],
    signal: AbortSignal,
    onGone: (ids: ReadonlySet<string>) => void,
  ) => {
    const current = () => !signal.aborted && isCurrentDatabase(database);
    const goneIds = async () => {
      const { rows } = await database.execute(
        `SELECT s.id, s.version FROM conversation_artifact_sessions s
         JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
         WHERE s.id IN (SELECT value FROM json_each(?)) AND ${listableConversationSession}`,
        [JSON.stringify(shown.map(({ id }) => id))],
      );
      const stored = new Map(rows.map(row => [row.id, row.version]));
      return shown.flatMap(({ id, version }) =>
        stored.get(id) === version ? [] : [id],
      );
    };
    let stop: (() => void) | undefined;
    signal.addEventListener('abort', () => stop?.(), { once: true });
    const check = async () => {
      while (current()) {
        // The wakeup comes before the write itself was submitted.
        if (
          !(await awaitIndependentReadSettlement(database, undefined, signal))
        )
          return;
        const revision = current() && captureIndependentReadRevision(database);
        if (!revision) return;
        const gone = await goneIds();
        if (!current()) return;
        if (!revision.current()) continue;
        if (gone.length) return onGone(new Set(gone));
        stop = revision.watch(() => {
          stop?.();
          start();
        });
        if (stop) return;
      }
    };
    const start = () => {
      check().catch(() => {});
    };
    start();
  };
}
