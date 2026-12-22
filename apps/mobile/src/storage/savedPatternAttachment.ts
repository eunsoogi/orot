import { RetainedSourceInvalidError } from '../aiFeatures/integration/retainedSourceError';
import type { SqlExecutor } from '@orot/storage';
import { conversationMaterialKind } from '../generatedReports/conversationMaterialKind';
import { fingerprint } from '../aiFeatures/integration/evidenceUtils';
import { decodeConversationArtifact } from './conversationArtifactCodec';
import {
  savedReportAccessWithdrawn,
  savedReportAccessWithdrawnBatch,
} from './savedReportDisplayAccess';

export const selectedPatternView = 'selected_health_pattern';

const exactPatternFrom = `
  FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.hidden=0
  JOIN conversation_artifact_generation g ON g.singleton=1 AND g.generation=s.generation
  WHERE (${conversationMaterialKind()})='health_pattern'`;

export function isSelectedPatternLocator(locator: unknown) {
  return (
    !!locator &&
    typeof locator === 'object' &&
    'view' in locator &&
    locator.view === selectedPatternView
  );
}

/** Discover only the metadata of the same committed items available in Records. */
export async function listSavedPatternAttachments(
  tx: SqlExecutor,
  current: () => boolean,
) {
  const pageSize = 64;
  const rows: { id: string; savedAt: string }[] = [];
  let cursor: { id: string; savedAt: string } | undefined;
  while (current()) {
    const { rows: page } = await tx.execute(
      `SELECT a.id, a.created_at AS savedAt ${exactPatternFrom}
       ${cursor ? 'AND (a.created_at < ? OR (a.created_at = ? AND a.id > ?))' : ''}
       ORDER BY a.created_at DESC, a.id ASC LIMIT ?`,
      cursor
        ? [cursor.savedAt, cursor.savedAt, cursor.id, pageSize]
        : [pageSize],
    );
    if (!current()) return [];
    const candidates = page.flatMap(({ id, savedAt }) =>
      typeof id === 'string' && typeof savedAt === 'string'
        ? [{ id, savedAt }]
        : [],
    );
    if (candidates.length !== page.length) return [];
    const withdrawn = await savedReportAccessWithdrawnBatch(
      tx,
      candidates.map(({ id }) => id),
    );
    if (!current()) return [];
    rows.push(...candidates.filter(({ id }) => !withdrawn.has(id)));
    if (page.length < pageSize) return rows;
    cursor = candidates[candidates.length - 1];
  }
  return [];
}

/** Reopen only the selected saved artifact; no period projections or model reads. */
export async function readSavedPatternAttachment(
  tx: SqlExecutor,
  id: string,
  current: () => boolean,
) {
  if (!current()) return null;
  const result = await tx.execute(
    `SELECT a.result_json ${exactPatternFrom} AND a.id=?`,
    [id],
  );
  if (!current()) return null;
  const saved = decodeConversationArtifact(result.rows[0]?.result_json);
  if (
    saved?.status !== 'complete' ||
    saved.id !== id ||
    !saved.healthPattern ||
    saved.citations === undefined ||
    (await savedReportAccessWithdrawn(tx, id, true)) ||
    !current()
  )
    return null;
  return { saved, pattern: saved.healthPattern, revision: fingerprint(saved) };
}

/** Keep the exact historical Pattern artifact; do not recompute its health inputs. */
export async function assertSelectedPatternAttachment(
  tx: SqlExecutor,
  id: string,
  revision: string,
) {
  const saved = await readSavedPatternAttachment(tx, id, () => true);
  if (saved?.revision !== revision)
    throw new RetainedSourceInvalidError(
      'The selected saved pattern changed or was removed.',
    );
}
