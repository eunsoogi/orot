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
  createdAt: string;
  directPhoto?: boolean;
}>;

export type ResolvedSingleAnswerBranch =
  | Readonly<{
      status: 'ready';
      branch: SingleAnswerDeletionBranch;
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

const exactDirectPhotoSql = `SELECT s.version, s.generation
  FROM conversation_direct_photo_replies p
  JOIN conversation_artifact_sessions s ON s.id = p.session_id AND s.hidden = 0
  JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
  WHERE p.id = ? AND p.session_id = ? AND p.created_at = ?
    AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions rm WHERE rm.id = s.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts d WHERE d.id = p.id)`;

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
    if (!(await hasStorageTable(tx, 'conversation_direct_photo_replies')))
      return { status: 'unavailable' };
    const found = await tx.execute(exactDirectPhotoSql, [
      target.id,
      target.sessionId,
      target.createdAt,
    ]);
    const row = found.rows[0];
    if (
      found.rows.length !== 1 ||
      typeof row?.version !== 'number' ||
      typeof row?.generation !== 'number'
    )
      return { status: 'unavailable' };
    return {
      status: 'ready',
      branch: 'direct_photo_turn',
      sessionVersion: row.version,
      generation: row.generation,
    };
  }

  const base = await tx.execute(
    `SELECT s.version, s.generation, a.result_json ${exactAnswerArtifactWhere}`,
    [target.id, target.sessionId, target.createdAt],
  );
  const row = base.rows[0];
  if (
    base.rows.length !== 1 ||
    typeof row?.version !== 'number' ||
    typeof row?.generation !== 'number'
  )
    return { status: 'unavailable' };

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
    target.createdAt,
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
  let parsed: Record<string, unknown>;
  try {
    parsed = JSON.parse(row.result_json) as Record<string, unknown>;
  } catch {
    return { status: 'unavailable' };
  }
  if (parsed.status !== undefined && parsed.status !== 'complete')
    return { status: 'unavailable' };

  return {
    status: 'ready',
    branch: 'legacy_pre_checkpoint_turn',
    sessionVersion: row.version,
    generation: row.generation,
  };
}
