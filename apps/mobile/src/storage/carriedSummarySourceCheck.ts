import type { SqlExecutor } from '@orot/storage';
import { carriedRevision } from './carriedSummaryRevision';
import type { CarriedSummarySource } from './carriedSummaryStore';
import { readCarriedCall, readCarriedTurn } from './carriedSummaryTurns';
import { recordMarkedDeleted } from './typedDeletionMarkers';

/** Whether a source is still what the request read. A day made again meanwhile
 * is not: its replaced version is only watched once a summary uses it, so an
 * edit in between would be missed. The new version has its own request. */
export async function carriedSourceUnchanged(
  tx: SqlExecutor,
  source: CarriedSummarySource,
) {
  if (source.kind === 'daily') {
    const { rows } = await tx.execute(
      `SELECT 1 FROM daily_report_heads h WHERE h.active_run_id = ? AND h.deleted = 0
        AND NOT EXISTS (SELECT 1 FROM conversation_invalid_summaries i WHERE i.id = h.active_run_id)`,
      [source.id],
    );
    return rows.length > 0;
  }
  if (source.kind === 'turn') {
    // The person can delete some of its prepared questions while the request
    // runs. The turn stays, but the request still holds their text.
    const turn = await readCarriedTurn(tx, source.id);
    return (
      !!turn && carriedRevision.turn(turn.visitQuestions) === source.revision
    );
  }
  if (source.kind === 'call')
    return (await readCarriedCall(tx, source.id))?.call === source.revision;
  if (source.kind === 'recap') {
    const { rows } = await tx.execute(
      `SELECT payload_json FROM recap_results r WHERE r.recording_id = ? AND NOT (${recordMarkedDeleted('r.recording_id', "'source_record'")})`,
      [source.id],
    );
    return (
      carriedRevision.recap(String(rows[0]?.payload_json)) === source.revision
    );
  }
  if (source.kind === 'visit')
    return (
      (await readCarriedVisit(tx, source.id))?.revision === source.revision
    );
  return true;
}

/** Title and time of one visit that is not marked as deleted. Nothing else of
 * the visit is read. */
export async function readCarriedVisit(sql: SqlExecutor, id: string) {
  const row = (
    await sql.execute(
      `SELECT effective_at, json_extract(payload_json, '$.calendarEventSnapshot.title') AS title FROM appointments v WHERE v.id = ? AND NOT (${recordMarkedDeleted('v.id', "'appointment'")})`,
      [id],
    )
  ).rows[0];
  if (typeof row?.effective_at !== 'string') return;
  const title = typeof row.title === 'string' ? row.title : undefined;
  return {
    title,
    at: row.effective_at,
    revision: carriedRevision.visit(title, row.effective_at),
  };
}
