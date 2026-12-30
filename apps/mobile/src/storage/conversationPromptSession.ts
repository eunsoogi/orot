import type { SqlDatabase } from '@orot/storage';
import { PROMPT_CHECKPOINT_TABLE as table } from './conversationPromptCheckpointSchema';
import {
  createPromptRouteStorage,
  promptCheckpointReadSql,
  promptCheckpointWrite,
  promptRouteGeneration,
} from './conversationPromptRoute';
import {
  coversAnotherSession,
  releasePromptSlot,
} from './conversationPromptSessionRange';
import {
  MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES,
  MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH,
  parsePromptPrefixEntries,
  promptPrefixMatches,
  readEligiblePromptTurns,
  utf8Length,
  type PromptCheckpointInput,
  type PromptCheckpointPlan,
  type PromptCheckpointPublication,
  type PromptCheckpointRead,
} from './conversationPromptTurns';

export * from './conversationPromptTurns';

export function validPromptCheckpointInput(input: PromptCheckpointInput) {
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
  // The archive's schema gate also rejects an owner retired while it awaited
  // initialization. Map that interruption to the same result as retirement
  // in the transaction, without masking a failure on a current database.
  async function ready() {
    if (!isCurrent()) return false;
    try {
      await ensure();
    } catch (error) {
      if (isCurrent()) throw error;
      return false;
    }
    return isCurrent();
  }

  return {
    ...createPromptRouteStorage(database, ready, isCurrent),
    /** Every eligible turn of the newest session, or of the one `requestId`
     * was asked in, oldest first, with no page limit. Null when cancelled or
     * when the owner is not current. */
    async readEligiblePromptSession(
      sessionId: string,
      version: number,
      signal: AbortSignal,
      requestId?: string,
    ) {
      if (signal.aborted || !(await ready())) return null;
      if (signal.aborted) return null;
      const turns = await readEligiblePromptTurns(
        database,
        sessionId,
        version,
        requestId,
      );
      return signal.aborted || !isCurrent() ? null : turns;
    },

    /** Check the eligible prefix, planned verbatim turns and prior row in one
     * write transaction. New turns after the planned tail are still allowed. */
    async publishPromptCheckpoint(
      input: PromptCheckpointInput,
      signal: AbortSignal,
      plan?: PromptCheckpointPlan,
    ): Promise<PromptCheckpointPublication> {
      if (!validPromptCheckpointInput(input)) return 'invalid';
      if (signal.aborted) return 'cancelled';
      if (!(await ready())) return 'owner_changed';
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
          if (
            !promptPrefixMatches(turns, input.prefix.entries) ||
            (plan &&
              !promptPrefixMatches(turns.slice(input.prefix.count), plan.tail))
          ) {
            result = 'prefix_changed';
            return;
          }
          if (signal.aborted) return;
          if (plan && !plan.previous) await releasePromptSlot(tx, input);
          const { sql, args } = promptCheckpointWrite(input, plan);
          const written = await tx.execute(sql, args);
          // A lost same-route comparison leaves the winner intact. The graph
          // can still read a fresh fallback unless the route itself retired.
          if (plan && written.rowsAffected === 0) {
            const current = await promptRouteGeneration(tx, input);
            result = signal.aborted
              ? 'cancelled'
              : isCurrent() && current === plan.generation
                ? 'prefix_changed'
                : 'owner_changed';
            return;
          }
          // The final cancellation and ownership check and the commit run in
          // one synchronous step: no other task can interleave, so a write is
          // either committed while both still hold or rolled back unseen.
          if (signal.aborted || !isCurrent() || written.rowsAffected !== 1) {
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
     * whole eligible session. An active measured route may request the raw
     * projection without skipping the same transactional checkpoint retirement.
     * One of another session is left for a request that still needs it. */
    async readPromptCheckpoint(
      sessionId: string,
      version: number,
      routeKey: string,
      signal: AbortSignal,
      requestId?: string,
      fullSession?: { readonly generation: string },
    ): Promise<PromptCheckpointRead> {
      if (signal.aborted) return { status: 'cancelled' };
      if (!(await ready())) return { status: 'owner_changed' };
      let result: PromptCheckpointRead = { status: 'cancelled' };
      const route = { sessionId, version, routeKey };
      const unavailable = (): PromptCheckpointRead => ({
        status: signal.aborted ? 'cancelled' : 'owner_changed',
      });
      await database
        .transaction(async tx => {
          if (signal.aborted) return;
          const turns = await readEligiblePromptTurns(
            tx,
            sessionId,
            version,
            requestId,
          );
          if (
            !turns ||
            !isCurrent() ||
            (fullSession &&
              (await promptRouteGeneration(tx, route)) !==
                fullSession.generation)
          ) {
            result = unavailable();
            return;
          }
          const { rows } = await tx.execute(promptCheckpointReadSql, [
            sessionId,
            routeKey,
          ]);
          const row = rows[0];
          const entries = row && parsePromptPrefixEntries(row.covered_json);
          if (
            !row ||
            (await coversAnotherSession(tx, sessionId, entries, requestId))
          ) {
            result = { status: 'absent', turns };
            return;
          }
          if (
            row.session_version !== version ||
            !entries ||
            entries.length !== row.covered_count ||
            (row.payload_kind !== 'local_summary' &&
              row.payload_kind !== 'provider_compaction') ||
            typeof row.payload !== 'string' ||
            typeof row.created_at !== 'string' ||
            !promptPrefixMatches(turns, entries)
          ) {
            if (signal.aborted || !isCurrent()) throw interrupted;
            await tx.execute(
              `DELETE FROM ${table} WHERE session_id=? AND route_key=?`,
              [sessionId, routeKey],
            );
            if (signal.aborted || !isCurrent()) throw interrupted;
            tx.commit();
            result = { status: 'stale', turns };
            return;
          }
          result = {
            status: 'current',
            storedRow: row,
            payloadKind: row.payload_kind,
            payload: row.payload,
            prefix: { count: entries.length, entries },
            tail: turns.slice(entries.length),
            ...(fullSession ? { fullSession: turns } : {}),
          };
        })
        .catch(error => {
          if (error !== interrupted) throw error;
          result = unavailable();
        });
      return !signal.aborted && isCurrent() ? result : unavailable();
    },
  };
}
