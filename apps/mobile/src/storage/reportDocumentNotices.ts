import {
  localQueryTimestampKeyExpression,
  STORAGE_TABLES,
  type SqlExecutor,
} from '@orot/storage';
import { markerMatchesKind } from './typedDeletionMarkers';

const notices = 'saved_report_new_document_notices';
const sourceTable = STORAGE_TABLES.source_record.table;
const spanTable = STORAGE_TABLES.evidence_span.table;
const parent = (row: string) =>
  `json_extract(${row}.payload_json,'$.sourceRecordId')`;
const date = (row: string) =>
  `json_extract(${row}.payload_json,'$.effectiveAt')`;
const medical = (row: string) =>
  `json_extract(${row}.payload_json,'$.sourceKind')='medical_document'`;
const indexed = (
  row: string,
) => `json_extract(${row}.payload_json,'$.locator.kind')='document_range'
  AND json_type(${row}.payload_json,'$.locator.pageNumber')='integer'
  AND json_extract(${row}.payload_json,'$.locator.pageNumber')>0
  AND length(trim(json_extract(${row}.payload_json,'$.text')))>0`;
const tombstones = [
  'source_deletion_tombstones',
  'agent_memory_removed_sources',
] as const;

export const savedReportDocumentNoticeSql = (id: string): string =>
  `EXISTS(SELECT 1 FROM ${notices} n WHERE n.artifact_id=${id})`;

/** No document bytes or dates are stored here. The report ID already owns its
 * immutable result; removal and replacement purge its separate markers. */
export async function setupReportDocumentNotices(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${notices} (
    artifact_id TEXT NOT NULL, document_id TEXT NOT NULL,
    PRIMARY KEY(artifact_id,document_id)
  ) WITHOUT ROWID`);
  await tx.execute(`CREATE INDEX IF NOT EXISTS saved_report_new_document_by_source
    ON ${notices}(document_id)`);
  // A durable typed result with conflicting or missing period bindings
  // cannot establish whether the newly available document belongs to it.
  const exactPeriod = `SELECT artifact_id AS id,MIN(from_key) AS from_key,MAX(to_key) AS to_key
    FROM conversation_artifact_periods GROUP BY artifact_id
    HAVING MIN(from_key)=MAX(from_key) AND MIN(to_key)=MAX(to_key)`;
  const reportOwner = `json_extract(r.result_json,'$.entryIntent')='possibilities'
    AND json_extract(r.result_json,'$.status')='complete'
    AND (json_extract(r.result_json,'$.possibilityOriginal.version')=1
      OR (json_extract(r.result_json,'$.possibilityOverviewOriginal.report.version')=1
          AND json_type(r.result_json,'$.possibilityOverviewOriginal.provenance')='text'))
    AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id=r.id)
    AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=r.id)
    AND EXISTS (
      SELECT 1 FROM conversation_artifact_sessions s
      JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
      JOIN conversation_completions c ON c.message_id=r.id AND c.session_id=s.id
      JOIN conversation_requests q ON q.id=c.request_id AND q.session_id=s.id AND q.session_version=s.version
      WHERE s.id=r.session_id AND s.hidden=0 AND c.request_id=r.id
        AND q.status='completed' AND q.created_at=r.created_at AND q.input_json IS NULL AND q.interruption_reason IS NULL
        AND NOT EXISTS(SELECT 1 FROM conversation_artifact_removed_sessions d WHERE d.id=s.id)
    )`;
  const clear = (id: string) =>
    `DELETE FROM ${notices} WHERE document_id=${id};`;
  const clearedDocument = (table: string) =>
    `NOT EXISTS(SELECT 1 FROM ${table} tomb WHERE tomb.source_id=d.id AND ${markerMatchesKind(table, 'd.id', "'source_record'")})`;
  const admitted = (
    id: string,
  ) => `INSERT INTO ${notices}(artifact_id,document_id)
    SELECT r.id,d.id FROM ${sourceTable} d
    JOIN (${exactPeriod}) p
      ON p.from_key<=${localQueryTimestampKeyExpression(date('d'))}
      AND ${localQueryTimestampKeyExpression(date('d'))}<p.to_key
    JOIN conversation_artifacts r ON r.id=p.id
    WHERE d.id=${id} AND ${medical('d')} AND strftime('%s',${date('d')}) IS NOT NULL
      AND ${reportOwner}
      AND ${tombstones.map(clearedDocument).join(' AND ')}
      AND EXISTS(SELECT 1 FROM ${spanTable} e WHERE ${parent('e')}=d.id AND ${indexed('e')})
      AND NOT EXISTS (SELECT 1 FROM ${notices} n WHERE n.artifact_id=r.id AND n.document_id=d.id);`;
  // A date write owns the marker even when it moves out of the saved period.
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS report_document_notice_possibility_date
    AFTER UPDATE OF payload_json ON ${sourceTable}
    WHEN (${medical('OLD')} OR ${medical('NEW')})
      AND (${date('OLD')} IS NOT ${date('NEW')} OR (${medical('OLD')}) IS NOT (${medical('NEW')}))
    BEGIN ${clear('OLD.id')} ${admitted('NEW.id')} END`);
  // A document isn't searchable merely because a file/source row was committed.
  // Only the first committed, nonempty PDF page for that parent creates a notice.
  for (const event of ['INSERT', 'UPDATE'] as const)
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS report_document_notice_possibility_indexed_${event.toLowerCase()}
      AFTER ${event} ON ${spanTable}
      WHEN ${indexed('NEW')}
       ${event === 'UPDATE' ? `AND (NOT COALESCE((${indexed('OLD')}),0) OR ${parent('OLD')} IS NOT ${parent('NEW')})` : ''}
       AND NOT EXISTS(SELECT 1 FROM ${spanTable} e WHERE e.id<>NEW.id AND ${parent('e')}=${parent('NEW')} AND ${indexed('e')})
      BEGIN ${admitted(parent('NEW'))} END`);
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS report_document_notice_possibility_removed
    AFTER DELETE ON ${sourceTable} WHEN ${medical('OLD')} BEGIN ${clear('OLD.id')} END`);
  for (const event of ['DELETE', 'UPDATE'] as const)
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS report_document_notice_possibility_unindexed_${event.toLowerCase()}
      AFTER ${event} ON ${spanTable} WHEN ${indexed('OLD')}
        AND NOT EXISTS(SELECT 1 FROM ${spanTable} e WHERE ${parent('e')}=${parent('OLD')} AND ${indexed('e')})
      BEGIN ${clear(parent('OLD'))} END`);
  for (const table of tombstones)
    for (const event of ['INSERT', 'DELETE'] as const) {
      const row = event === 'INSERT' ? 'NEW' : 'OLD';
      await tx.execute(`CREATE TRIGGER IF NOT EXISTS report_document_notice_possibility_${table}_${event.toLowerCase()}
        AFTER ${event} ON ${table}
        WHEN ${markerMatchesKind(table, `${row}.source_id`, "'source_record'")}
        BEGIN ${clear(`${row}.source_id`)} END`);
    }
  for (const event of ['DELETE', 'UPDATE'] as const)
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS report_document_notice_possibility_parent_${event.toLowerCase()}
      AFTER ${event} ON conversation_artifacts
      ${event === 'UPDATE' ? 'WHEN OLD.id IS NOT NEW.id OR OLD.result_json IS NOT NEW.result_json' : ''}
      BEGIN DELETE FROM ${notices} WHERE artifact_id=OLD.id; END`);
}
