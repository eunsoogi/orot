import type { SqlExecutor } from '@orot/storage';
import { canRetainRemovedMaterialQuestion } from './removedMaterialQuestion';
import { readRemovableAttachmentInput } from './removedAttachmentArtifact';
import { storedPhotoReplyID } from './conversationStoredPhotoLinks';
import { hasStorageTable } from './storageTableExists';

export type SingleAnswerDeletionBranch =
  | 'plain_preserve_question'
  | 'direct_photo_turn'
  | 'attachment_turn'
  | 'legacy_pre_checkpoint_turn';

export type SingleAnswerDeletionTarget = Readonly<{
  id: string;
  sessionId: string;
  /** Exact DB `created_at` when known (e.g. restored rows). */
  createdAt?: string;
  /** Answer completion timestamp for live turns whose DB `created_at` is the request instant. */
  answerCreatedAt?: string;
  directPhoto?: boolean;
}>;

export type ResolvedSingleAnswerBranch =
  | Readonly<{
      status: 'ready';
      branch: SingleAnswerDeletionBranch;
      createdAt: string;
      sessionVersion: number;
      generation: number;
    }>
  | Readonly<{ status: 'active_work' | 'unavailable' }>;

export const exactAnswerArtifactWhere = `FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
  WHERE a.id = ? AND a.session_id = ? AND a.created_at = ?
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions rm WHERE rm.id = s.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)`;

const directPhotoWhere = `FROM conversation_direct_photo_replies p
  JOIN conversation_artifact_sessions s ON s.id = p.session_id AND s.hidden = 0
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
  WHERE p.id = ? AND p.session_id = ? AND p.created_at = ?
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions rm WHERE rm.id = s.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)`;

const liveAnswerLookupSql = `SELECT a.created_at, s.version, s.generation, a.result_json
  FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id = a.session_id AND s.hidden = 0
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
  WHERE a.id = ? AND a.session_id = ?
    AND (a.created_at = ? OR (json_valid(a.result_json) AND json_extract(a.result_json, '$.answerCreatedAt') = ?))
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions rm WHERE rm.id = s.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = a.id)`;

/**
 * Determine which exact deletion branch applies to a single answer without
 * mutating storage. Any row with a mismatched, incomplete, or corrupted
 * checkpoint aborts safely instead of falling back to turn-whole removal.
 */
export async function resolveSingleAnswerBranch(
  tx: SqlExecutor,
  target: SingleAnswerDeletionTarget,
  hasActiveWork?: (sessionId: string, answerId: string) => boolean,
): Promise<ResolvedSingleAnswerBranch> {
  if (hasActiveWork?.(target.sessionId, target.id))
    return { status: 'active_work' };

  if (target.directPhoto || storedPhotoReplyID.test(target.id)) {
    const matchCreatedAt = target.createdAt ?? target.answerCreatedAt;
    if (
      !matchCreatedAt ||
      !(await hasStorageTable(tx, 'conversation_direct_photo_replies'))
    )
      return { status: 'unavailable' };
    const found = await tx.execute(
      `SELECT p.created_at, s.version, s.generation ${directPhotoWhere}`,
      [target.id, target.sessionId, matchCreatedAt],
    );
    const row = found.rows[0];
    if (
      found.rows.length !== 1 ||
      typeof row?.created_at !== 'string' ||
      typeof row?.version !== 'number' ||
      typeof row?.generation !== 'number'
    )
      return { status: 'unavailable' };
    return {
      status: 'ready',
      branch: 'direct_photo_turn',
      createdAt: row.created_at,
      sessionVersion: row.version,
      generation: row.generation,
    };
  }

  const base = target.createdAt
    ? await tx.execute(
        `SELECT a.created_at, s.version, s.generation, a.result_json ${exactAnswerArtifactWhere}`,
        [target.id, target.sessionId, target.createdAt],
      )
    : target.answerCreatedAt
      ? await tx.execute(liveAnswerLookupSql, [
          target.id,
          target.sessionId,
          target.answerCreatedAt,
          target.answerCreatedAt,
        ])
      : { rows: [] };
  const row = base.rows[0];
  if (
    base.rows.length !== 1 ||
    typeof row?.created_at !== 'string' ||
    typeof row?.version !== 'number' ||
    typeof row?.generation !== 'number'
  )
    return { status: 'unavailable' };
  const exactCreatedAt = row.created_at;

  const hasRequests = await hasStorageTable(tx, 'conversation_requests');
  if (hasRequests) {
    const active = await tx.execute(
      "SELECT 1 FROM conversation_requests WHERE id = ? AND status = 'active'",
      [target.id],
    );
    if (active.rows.length > 0) return { status: 'active_work' };
  }

  const selection = `SELECT a.id ${exactAnswerArtifactWhere} AND s.version = ? AND s.generation = ?`;
  const args = [
    target.id,
    target.sessionId,
    exactCreatedAt,
    row.version,
    row.generation,
  ];
  if (
    hasRequests &&
    (await canRetainRemovedMaterialQuestion(tx, selection, args))
  ) {
    return {
      status: 'ready',
      branch: 'plain_preserve_question',
      createdAt: exactCreatedAt,
      sessionVersion: row.version,
      generation: row.generation,
    };
  }
  if (
    hasRequests &&
    (await readRemovableAttachmentInput(tx, selection, args))
  ) {
    return {
      status: 'ready',
      branch: 'attachment_turn',
      createdAt: exactCreatedAt,
      sessionVersion: row.version,
      generation: row.generation,
    };
  }

  // Pre-checkpoint legacy turns have no checkpoint or identity rows at all.
  // Any present checkpoint/identity row that failed both checks above aborts safely.
  const checkpointChecks: [string, string, string[]][] = [
    [
      'conversation_requests',
      'SELECT 1 FROM conversation_requests WHERE id = ?',
      [target.id],
    ],
    [
      'conversation_completions',
      'SELECT 1 FROM conversation_completions WHERE request_id = ? OR message_id = ?',
      [target.id, target.id],
    ],
    [
      'conversation_request_sources',
      'SELECT 1 FROM conversation_request_sources WHERE request_id = ?',
      [target.id],
    ],
    [
      'conversation_request_identities',
      'SELECT 1 FROM conversation_request_identities WHERE id = ?',
      [target.id],
    ],
  ];
  for (const [name, sql, params] of checkpointChecks) {
    if (
      (await hasStorageTable(tx, name)) &&
      (await tx.execute(sql, params)).rows.length > 0
    )
      return { status: 'unavailable' };
  }

  if (typeof row.result_json !== 'string') return { status: 'unavailable' };
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.result_json);
  } catch {
    return { status: 'unavailable' };
  }
  if (parsed === null || typeof parsed !== 'object' || Array.isArray(parsed))
    return { status: 'unavailable' };
  const status = (parsed as Record<string, unknown>).status;
  if (status !== undefined && status !== 'complete')
    return { status: 'unavailable' };

  return {
    status: 'ready',
    branch: 'legacy_pre_checkpoint_turn',
    createdAt: exactCreatedAt,
    sessionVersion: row.version,
    generation: row.generation,
  };
}
