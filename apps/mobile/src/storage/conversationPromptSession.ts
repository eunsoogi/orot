import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  fingerprintText,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';
import {
  PROTECTED_PROMPT_DOCUMENT_SQL as document,
  PROTECTED_PROMPT_ELIGIBLE_SQL as eligible,
  PROTECTED_PROMPT_OWNER_SQL as owner,
} from './protectedPromptHistory';
import { PROMPT_CHECKPOINT_TABLE as table } from './conversationPromptCheckpointSchema';

/** One committed, prompt-eligible turn of the active session, oldest first. */
export type EligiblePromptTurn = Readonly<{
  id: string;
  createdAt: string;
  question: string;
  answer: string;
  /** Local change detector over id, time, and text. Never sent or logged. */
  digest: string;
}>;
/** Identity of one turn inside a covered prefix. It holds no user text. */
export type PromptPrefixEntry = Readonly<{
  id: string;
  createdAt: string;
  digest: string;
}>;
/** The exact ordered prefix a checkpoint covers. */
export type PromptPrefixWitness = Readonly<{
  count: number;
  entries: readonly PromptPrefixEntry[];
}>;
export type PromptCheckpointPayloadKind =
  'local_summary' | 'provider_compaction';
export type PromptCheckpointInput = Readonly<{
  sessionId: string;
  version: number;
  /** Opaque model, route, and account identity chosen by the caller. */
  routeKey: string;
  prefix: PromptPrefixWitness;
  payloadKind: PromptCheckpointPayloadKind;
  /** Summary text or opaque provider continuation state. Never logged. */
  payload: string;
  createdAt: string;
}>;
export type PromptCheckpointPublication =
  'published' | 'cancelled' | 'owner_changed' | 'prefix_changed' | 'invalid';
export type PromptCheckpointRead =
  | { readonly status: 'cancelled' | 'owner_changed' }
  /** No checkpoint for this route; `turns` is the whole eligible session. */
  | { readonly status: 'absent'; readonly turns: readonly EligiblePromptTurn[] }
  /** A stored checkpoint no longer matched and was removed. */
  | { readonly status: 'stale'; readonly turns: readonly EligiblePromptTurn[] }
  | {
      readonly status: 'current';
      readonly payloadKind: PromptCheckpointPayloadKind;
      readonly payload: string;
      readonly prefix: PromptPrefixWitness;
      /** Every eligible turn after the covered prefix, verbatim and in order. */
      readonly tail: readonly EligiblePromptTurn[];
    };

export const MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES = 256 * 1024;
export const MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH = 1024;

export function eligiblePromptTurnDigest(
  turn: Omit<EligiblePromptTurn, 'digest'>,
) {
  return fingerprintText(
    stableJson({
      id: turn.id,
      createdAt: turn.createdAt,
      question: turn.question,
      answer: turn.answer,
    }),
  );
}

/** Witness for the first `count` turns of one full-session read. */
export function promptPrefixWitness(
  turns: readonly EligiblePromptTurn[],
  count: number,
): PromptPrefixWitness {
  if (!Number.isSafeInteger(count) || count < 1 || count > turns.length)
    throw new RangeError('Prompt prefix count is outside the session.');
  return {
    count,
    entries: turns
      .slice(0, count)
      .map(({ id, createdAt, digest }) => ({ id, createdAt, digest })),
  };
}

function utf8Length(text: string) {
  let bytes = 0;
  for (let i = 0; i < text.length; i++) {
    const code = text.charCodeAt(i);
    if (code < 0x80) bytes += 1;
    else if (code < 0x800) bytes += 2;
    else if (code >= 0xd800 && code < 0xdc00 && i + 1 < text.length) {
      bytes += 4;
      i++;
    } else bytes += 3;
  }
  return bytes;
}

function parseEntries(value: unknown): PromptPrefixEntry[] | undefined {
  if (typeof value !== 'string') return;
  let parsed: unknown;
  try {
    parsed = JSON.parse(value);
  } catch {
    return;
  }
  if (!Array.isArray(parsed)) return;
  const entries: PromptPrefixEntry[] = [];
  for (const item of parsed) {
    if (
      !item ||
      typeof item !== 'object' ||
      typeof item.id !== 'string' ||
      typeof item.createdAt !== 'string' ||
      typeof item.digest !== 'string'
    )
      return;
    entries.push({
      id: item.id,
      createdAt: item.createdAt,
      digest: item.digest,
    });
  }
  return entries;
}

function prefixMatches(
  turns: readonly EligiblePromptTurn[],
  entries: readonly PromptPrefixEntry[],
) {
  return (
    entries.length > 0 &&
    entries.length <= turns.length &&
    entries.every(
      (entry, index) =>
        turns[index]!.id === entry.id &&
        turns[index]!.createdAt === entry.createdAt &&
        turns[index]!.digest === entry.digest,
    )
  );
}

/** Read every eligible turn of the active owner in one statement snapshot.
 * Returns null when the session, version, or generation is not current. */
async function readSession(
  executor: SqlExecutor,
  sessionId: string,
  version: number,
): Promise<EligiblePromptTurn[] | null> {
  const { rows } = await executor.execute(
    `SELECT * FROM (WITH owner AS (${owner})
      SELECT o.id AS owner_id, a.id, a.created_at,
        json_extract(${document}, '$.question') AS question,
        json_extract(${document}, '$.answer') AS answer
      FROM owner o LEFT JOIN conversation_artifacts a
        ON a.session_id=o.id AND ${eligible}
      ORDER BY a.created_at ASC, a.id ASC)`,
    [sessionId, version],
  );
  if (!rows.length) return null;
  const turns: EligiblePromptTurn[] = [];
  for (const row of rows) {
    if (row.id === null || row.id === undefined) continue;
    if (
      typeof row.id !== 'string' ||
      typeof row.created_at !== 'string' ||
      typeof row.question !== 'string' ||
      typeof row.answer !== 'string'
    )
      // An eligible row with a malformed body is not silently skipped.
      throw new Error('Eligible conversation turn is unreadable.');
    const turn = {
      id: row.id,
      createdAt: row.created_at,
      question: row.question,
      answer: row.answer,
    };
    turns.push({ ...turn, digest: eligiblePromptTurnDigest(turn) });
  }
  return turns;
}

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

/** Full-session prompt reader and the derived checkpoint store. Nothing here
 * activates a model route or rewrites the original transcript. */
export function createConversationPromptCheckpoints(
  database: SqlDatabase,
  ensure: () => Promise<void>,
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
      const turns = await readSession(database, sessionId, version);
      return signal.aborted ? null : turns;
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
      let result: PromptCheckpointPublication = 'cancelled';
      await database.transaction(async tx => {
        if (signal.aborted) return;
        const turns = await readSession(tx, input.sessionId, input.version);
        if (!turns) {
          result = 'owner_changed';
          return;
        }
        if (!prefixMatches(turns, input.prefix.entries)) {
          result = 'prefix_changed';
          return;
        }
        if (signal.aborted) return;
        const cutoff = input.prefix.entries[input.prefix.count - 1]!;
        await tx.execute(
          `INSERT OR REPLACE INTO ${table} (session_id, session_version, route_key, covered_count, cutoff_created_at, cutoff_id, covered_json, payload_kind, payload, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
          [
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
          ],
        );
        result = 'published';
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
        const turns = await readSession(tx, sessionId, version);
        if (!turns) {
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
        const entries = parseEntries(row.covered_json);
        if (
          row.session_version !== version ||
          !entries ||
          entries.length !== row.covered_count ||
          (row.payload_kind !== 'local_summary' &&
            row.payload_kind !== 'provider_compaction') ||
          typeof row.payload !== 'string' ||
          !prefixMatches(turns, entries)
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
      return signal.aborted ? { status: 'cancelled' } : result;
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
