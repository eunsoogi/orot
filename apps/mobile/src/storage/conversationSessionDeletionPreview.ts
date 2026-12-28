import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { hasStorageTable } from './storageTableExists';

export type SessionDeletionPreviewItemKind =
  | 'answer'
  | 'report_turn'
  | 'unavailable'
  | 'authored_question'
  | 'direct_photo'
  | 'voice_call'
  | 'saved_call_answer'
  | 'saved_research';

export type SessionDeletionPreviewItem = Readonly<{
  kind: SessionDeletionPreviewItemKind;
  id: string;
  createdAt: string | null;
  unavailable?: true;
}>;

export type ConversationSessionDeletionPreview = Readonly<{
  sessionId: string;
  version: number;
  generation: number;
  startedAt: string | null;
  endedAt: string | null;
  items: readonly SessionDeletionPreviewItem[];
  scopeRevision: string;
}>;

function classifyArtifact(
  raw: unknown,
): 'report_turn' | 'answer' | 'unavailable' {
  if (typeof raw !== 'string') return 'unavailable';
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
      return 'unavailable';
    const record = parsed as Record<string, unknown>;
    if (
      record.possibilityOriginal ||
      record.healthPattern ||
      record.dailyReport ||
      record.healthSummary ||
      record.visitQuestions
    )
      return 'report_turn';
    return 'answer';
  } catch {
    return 'unavailable';
  }
}

/**
 * Build the exact deletion scope preview for one conversation session.
 * Never infers ownership from neighboring rows or the active session, and
 * never includes standalone `symptom_summary_runs` records.
 */
export async function readSessionDeletionPreviewInTx(
  tx: SqlExecutor,
  sessionId: string,
): Promise<ConversationSessionDeletionPreview | null> {
  const session = await tx.execute(
    `SELECT s.id, s.version, s.generation
     FROM conversation_artifact_sessions s
     JOIN conversation_artifact_generation g ON g.singleton = 1 AND g.generation = s.generation
     WHERE s.id = ? AND s.hidden = 0
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions rm WHERE rm.id = s.id)`,
    [sessionId],
  );
  const s = session.rows[0];
  if (
    session.rows.length !== 1 ||
    typeof s?.version !== 'number' ||
    typeof s?.generation !== 'number'
  )
    return null;

  const items: SessionDeletionPreviewItem[] = [];
  const timestamps: string[] = [];
  const pushTime = (value: unknown) => {
    if (typeof value === 'string' && Number.isFinite(Date.parse(value)))
      timestamps.push(value);
  };

  const artifacts = await tx.execute(
    `SELECT id, created_at, result_json,
       EXISTS (SELECT 1 FROM conversation_invalid_parents i WHERE i.id = conversation_artifacts.id) AS invalid_parent
     FROM conversation_artifacts WHERE session_id = ? ORDER BY created_at ASC, id ASC`,
    [sessionId],
  );
  for (const row of artifacts.rows) {
    const createdAt =
      typeof row.created_at === 'string' ? row.created_at : null;
    pushTime(createdAt);
    const kind =
      row.invalid_parent === 1
        ? 'unavailable'
        : classifyArtifact(row.result_json);
    items.push({
      kind,
      id: String(row.id),
      createdAt,
      ...(kind === 'unavailable' ? { unavailable: true as const } : {}),
    });
  }

  const simpleTables: [string, SessionDeletionPreviewItemKind][] = [
    ['conversation_removed_material_questions', 'authored_question'],
    ['conversation_direct_photo_replies', 'direct_photo'],
    ['conversation_voice_end_markers', 'voice_call'],
  ];
  for (const [table, kind] of simpleTables) {
    if (!(await hasStorageTable(tx, table))) continue;
    const rows = await tx.execute(
      `SELECT id, created_at FROM ${table} WHERE session_id = ? ORDER BY created_at ASC, id ASC`,
      [sessionId],
    );
    for (const row of rows.rows) {
      const createdAt =
        typeof row.created_at === 'string' ? row.created_at : null;
      pushTime(createdAt);
      items.push({ kind, id: String(row.id), createdAt });
    }
  }

  if (await hasStorageTable(tx, 'heard_call_answers')) {
    const heard = await tx.execute(
      'SELECT id FROM heard_call_answers WHERE session_id = ? ORDER BY id ASC',
      [sessionId],
    );
    for (const row of heard.rows) {
      items.push({
        kind: 'saved_call_answer',
        id: String(row.id),
        createdAt: null,
      });
    }
  }

  if (await hasStorageTable(tx, 'research_artifacts')) {
    const research = await tx.execute(
      `SELECT id, json_extract(snapshot_json, '$.createdAt') AS created_at
       FROM research_artifacts
       WHERE json_extract(snapshot_json, '$.originSession') = ?
       ORDER BY id ASC`,
      [sessionId],
    );
    for (const row of research.rows) {
      const createdAt =
        typeof row.created_at === 'string' ? row.created_at : null;
      pushTime(createdAt);
      items.push({
        kind: 'saved_research',
        id: `research-${row.id}`,
        createdAt,
      });
    }
  }

  timestamps.sort((a, b) => Date.parse(a) - Date.parse(b));
  const startedAt = timestamps[0] ?? null;
  const endedAt = timestamps[timestamps.length - 1] ?? null;
  const scopeRevision = fingerprint({
    sessionId,
    version: s.version,
    generation: s.generation,
    items,
  });
  return {
    sessionId,
    version: s.version,
    generation: s.generation,
    startedAt,
    endedAt,
    items,
    scopeRevision,
  };
}

export async function readConversationSessionDeletionPreview(
  database: SqlDatabase,
  ensure: () => Promise<void>,
  sessionId: string,
): Promise<ConversationSessionDeletionPreview | null> {
  await ensure();
  return readSessionDeletionPreviewInTx(database, sessionId);
}
