/** Full-session prompt turns and exact prefix witnesses. Shared by the
 * checkpoint store; holds no write path. */
import {
  CLOSED_PROMPT_TURNS_SQL,
  closedPromptTurns,
} from './closedPromptTurns';
import type { SqlExecutor, SqlResult } from '@orot/storage';
import {
  fingerprintText,
  stableJson,
} from '../aiFeatures/integration/evidenceUtils';
import { inSessionOf } from './conversationSessionStarts';
import { VOICE_CALL_READING_SQL } from './voiceCallLineage';
import {
  inConversationOrder,
  voiceCallPromptRow,
} from './voiceCallPromptTurns';
import {
  PROTECTED_PROMPT_CALLS_SQL as calls,
  PROTECTED_PROMPT_DOCUMENT_SQL as document,
  PROTECTED_PROMPT_ELIGIBLE_SQL as eligible,
  PROTECTED_PROMPT_OWNER_SQL as owner,
} from './protectedPromptHistory';

/** One committed, prompt-eligible turn of the active session, oldest first, or
 * one part of a saved call transcript at the call's place among them. */
export type EligiblePromptTurn = Readonly<{
  id: string;
  createdAt: string;
  question: string;
  answer: string;
  transcriptPart?: true;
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
/** Retain the exact stored values, including the original JSON encoding. */
type StoredPromptCheckpoint = Readonly<SqlResult['rows'][number]>;

/** Publication preconditions held by the app only. A null previous row means
 * the planning read found no usable checkpoint and left the slot empty. */
export type PromptCheckpointPlan = Readonly<{
  generation: string;
  previous: StoredPromptCheckpoint | null;
  tail: readonly PromptPrefixEntry[];
}>;
export type PromptCheckpointRead =
  | { readonly status: 'cancelled' | 'owner_changed' }
  /** No checkpoint for this route; `turns` is the whole eligible session. */
  | { readonly status: 'absent'; readonly turns: readonly EligiblePromptTurn[] }
  /** A stored checkpoint no longer matched and was removed. */
  | { readonly status: 'stale'; readonly turns: readonly EligiblePromptTurn[] }
  | {
      readonly status: 'current';
      readonly storedRow: StoredPromptCheckpoint;
      readonly payloadKind: PromptCheckpointPayloadKind;
      readonly payload: string;
      readonly prefix: PromptPrefixWitness;
      /** Every eligible turn after the covered prefix, verbatim and in order. */
      readonly tail: readonly EligiblePromptTurn[];
      /** Local full projection requested by the active measured route only. */
      readonly fullSession?: readonly EligiblePromptTurn[];
    };

export const MAX_PROMPT_CHECKPOINT_PAYLOAD_BYTES = 256 * 1024;
export const MAX_PROMPT_CHECKPOINT_ROUTE_KEY_LENGTH = 1024;

export function eligiblePromptTurnDigest(
  turn: Omit<EligiblePromptTurn, 'digest' | 'transcriptPart'>,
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

export function utf8Length(text: string) {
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

export function parsePromptPrefixEntries(
  value: unknown,
): PromptPrefixEntry[] | undefined {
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

export function promptPrefixMatches(
  turns: readonly PromptPrefixEntry[],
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

/** Read every eligible turn of one session of the active owner in one statement
 * snapshot: the newest session, or the one that `requestId` was asked in.
 * Returns null when the session, version, or generation is not current. */
export async function readEligiblePromptTurns(
  executor: SqlExecutor,
  sessionId: string,
  version: number,
  requestId?: string,
): Promise<EligiblePromptTurn[] | null> {
  const { closed } = await closedPromptTurns(executor, sessionId);
  const { rows } = await executor.execute(
    `SELECT * FROM (WITH owner AS (${owner}), ${CLOSED_PROMPT_TURNS_SQL}, asked(id) AS (SELECT ?)
      SELECT o.id AS owner_id, a.id, a.created_at,
        json_extract(${document}, '$.question') AS question,
        json_extract(${document}, '$.answer') AS answer,
        NULL AS caption_json, NULL AS recorded, NULL AS cut
      FROM owner o LEFT JOIN conversation_artifacts a
        ON a.session_id=o.id AND ${eligible} AND ${inSessionOf('o.id', 'a.id', '(SELECT id FROM asked)')}
      UNION ALL SELECT o.id, m.id, m.created_at, NULL, NULL, c.caption_json, ${VOICE_CALL_READING_SQL} FROM ${calls}
        WHERE ${inSessionOf('o.id', 'm.id', '(SELECT id FROM asked)')})`,
    [sessionId, version, closed, requestId ?? null],
  );
  if (!rows.length) return null;
  const turns: EligiblePromptTurn[] = [];
  for (const row of rows) {
    if (row.id === null || row.id === undefined) continue;
    const call = voiceCallPromptRow(row);
    if (call) {
      for (const part of call.turns)
        turns.push({ ...part, digest: eligiblePromptTurnDigest(part) });
      continue;
    }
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
  return inConversationOrder(turns);
}
