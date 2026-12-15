import type { SqlDatabase } from '@orot/storage';
import { PROMPT_CHECKPOINT_TABLE as table } from './conversationPromptCheckpointSchema';
import {
  MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES,
  MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH,
  parsePromptPrefixEntries,
  promptPrefixMatches,
  readEligiblePromptTurns,
  utf8Length,
  type PromptCheckpointInput,
  type PromptCheckpointPublication,
  type PromptCheckpointRead,
} from './conversationPromptTurns';

export * from './conversationPromptTurns';

function validInput(input: PromptCheckpointInput) {
  const { prefix } = input;
  return (
    typeof input.sessionId === 'string' &&
    input.sessionId.length > 0 &&
    Number.isSafeInteger(input.version) &&
    typeof input.routeKey === 'string' &&
    input.routeKey.length > 0 &&
    input.routeKey.length <= MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH &&
    (input.payloadKind === 'local_summary' ||
      input.payloadKind === 'provider_compaction') &&
    typeof input.payload === 'string' &&
    input.payload.length > 0 &&
    utf8Length(input.payload) <= MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES &&
    Number.isFinite(Date.parse(input.createdAt)) &&
    Number.isSafeInteger(prefix.count) &&
    prefix.count > 0 &&
    prefix.entries.length === prefix.count &&
    new Set(prefix.entries.map(entry => entry.id)).size === prefix.count
  );
}

const columns = [
  'session_id',
  'session_version',
  'route_key',
  'covered_count',
  'cutoff_created_at',
  'cutoff_id',
  'covered_json',
  'payload_kind',
  'payload',
  'created_at',
] as const;
const insert = `INSERT OR REPLACE INTO ${table} (${columns.join(', ')}) VALUES (${columns.map(() => '?').join(', ')})`;

/** Thrown only to roll back an interrupted checkpoint write. */
const interrupted = new Error('Prompt checkpoint write interrupted.');

/** Full-session prompt reader and the derived checkpoint store. Nothing here
 * activates a model route or rewrites the original transcript. */
export function createConversationPromptCheckpoints(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  /** False once this connection's archive owner retired (for example after a
   * restore or account reset). Nothing read or written then is returned. */
  isCurrent: () => boolean = () => true,
) {
  return {
    /** Every eligible turn of the active session, oldest first, with no page
     * limit. Null when cancelled or when the owner is not current. */
    async readEligiblePromptSession(
      sessionId: string,
      version: number,
      signal: AbortSignal,
    ) {
      if (signal.aborted) return null;
      await ensure();
      if (signal.aborted) return null;
      const turns = await readEligiblePromptTurns(database, sessionId, version);
      return signal.aborted || !isCurrent() ? null : turns;
    },

    /** Publish only when the exact ordered prefix and owner are still current,
     * inside one write transaction. A later suffix does not block publication. */
    async publishPromptCheckpoint(
      input: PromptCheckpointInput,
      signal: AbortSignal,
    ): Promise<PromptCheckpointPublication> {
      if (!validInput(input)) return 'invalid';
      if (signal.aborted) return 'cancelled';
      await ensure();
      // Assigned inside the transaction callback; keep the declared unions.
      let result = 'cancelled' as PromptCheckpointPublication;
      await database
        .transaction(async tx => {
          if (signal.aborted) return;
          const turns = await readEligiblePromptTurns(
            tx,
            input.sessionId,
            input.version,
          );
          if (!turns || !isCurrent()) {
            result = 'owner_changed';
            return;
          }
          if (!promptPrefixMatches(turns, input.prefix.entries)) {
            result = 'prefix_changed';
            return;
          }
          if (signal.aborted) return;
          const cutoff = input.prefix.entries[input.prefix.count - 1]!;
          await tx.execute(insert, [
            input.sessionId,
            input.version,
            input.routeKey,
            input.prefix.count,
            cutoff.createdAt,
            cutoff.id,
            JSON.stringify(input.prefix.entries),
            input.payloadKind,
            input.payload,
            input.createdAt,
          ]);
          // The final cancellation and ownership check and the commit run in
          // one synchronous step: no other task can interleave, so a write is
          // either committed while both still hold or rolled back unseen.
          if (signal.aborted || !isCurrent()) {
            result = signal.aborted ? 'cancelled' : 'owner_changed';
            throw interrupted;
          }
          tx.commit();
          result = 'published';
        })
        .catch(error => {
          if (error !== interrupted) throw error;
        });
      return result;
    },

    /** Return the route's checkpoint with the exact uncompressed tail, or the
     * whole eligible session. A mismatched checkpoint is removed, not reused. */
    async readPromptCheckpoint(
      sessionId: string,
      version: number,
      routeKey: string,
      signal: AbortSignal,
    ): Promise<PromptCheckpointRead> {
      if (signal.aborted) return { status: 'cancelled' };
      await ensure();
      let result: PromptCheckpointRead = { status: 'cancelled' };
      await database.transaction(async tx => {
        if (signal.aborted) return;
        const turns = await readEligiblePromptTurns(tx, sessionId, version);
        if (!turns || !isCurrent()) {
          result = { status: 'owner_changed' };
          return;
        }
        const { rows } = await tx.execute(
          `SELECT session_version, covered_count, covered_json, payload_kind, payload FROM ${table} WHERE session_id=? AND route_key=?`,
          [sessionId, routeKey],
        );
        const row = rows[0];
        if (!row) {
          result = { status: 'absent', turns };
          return;
        }
        const entries = parsePromptPrefixEntries(row.covered_json);
        if (
          row.session_version !== version ||
          !entries ||
          entries.length !== row.covered_count ||
          (row.payload_kind !== 'local_summary' &&
            row.payload_kind !== 'provider_compaction') ||
          typeof row.payload !== 'string' ||
          !promptPrefixMatches(turns, entries)
        ) {
          await tx.execute(
            `DELETE FROM ${table} WHERE session_id=? AND route_key=?`,
            [sessionId, routeKey],
          );
          result = { status: 'stale', turns };
          return;
        }
        result = {
          status: 'current',
          payloadKind: row.payload_kind,
          payload: row.payload,
          prefix: { count: entries.length, entries },
          tail: turns.slice(entries.length),
        };
      });
      if (signal.aborted) return { status: 'cancelled' };
      return isCurrent() ? result : { status: 'owner_changed' };
    },

    /** Drop derived checkpoints for one session, or every session when the
     * selected model or account changes. Original turns are untouched. */
    async discardPromptCheckpoints(sessionId?: string) {
      await ensure();
      if (sessionId === undefined)
        await database.execute(`DELETE FROM ${table}`);
      else
        await database.execute(`DELETE FROM ${table} WHERE session_id=?`, [
          sessionId,
        ]);
    },
  };
}
