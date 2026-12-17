import {
  localQueryTimestampKeyExpression,
  type SqlExecutor,
} from '@orot/storage';
import { recentMaterialTimestampExpression } from '../generatedReports/recentMaterialTimestamp';
import {
  advanceRecentCatalogIndex,
  installRecentCatalogIndex,
  recentCatalogTriggerNames,
  type RecentCatalogIndex,
} from './recentCatalogIndex';

const member = 'recent_visit_members_v1';
export const recentVisitTable = 'recent_visit_catalog_v1';
export const recentVisitFill = 'recent_visit_catalog_fill_v1';
const clock = 'coalesce(q.recorded_at,q.effective_at,q.ingested_at)';
const rank = localQueryTimestampKeyExpression(
  recentMaterialTimestampExpression(clock),
);
const appointment = "json_extract(q.payload_json,'$.appointmentId')";
const valid = `julianday(${clock}) IS NOT NULL
  AND ${clock} GLOB '[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]T*'`;

/** Keep only eligible members and their raw stamp. The winner orders by
 * absolute time; an equal rank keeps the first stock source rowid. */
const index: RecentCatalogIndex = {
  table: member,
  fill: recentVisitFill,
  source: 'visit_questions',
  columns: 'id,created_at,rank,appointment,source_rowid',
  definition: `id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL,
    rank TEXT NOT NULL, appointment TEXT NOT NULL, source_rowid INTEGER NOT NULL`,
  projection: `SELECT q.id,${clock},${rank},${appointment},q.rowid
    FROM visit_questions q WHERE CASE WHEN json_valid(q.payload_json) THEN (
      ${valid} AND json_type(q.payload_json,'$.appointmentId')='text'
      AND length(${appointment})>0
    ) ELSE 0 END
    AND NOT EXISTS (SELECT 1 FROM visit_period_policy p
      WHERE p.question_id=q.id AND p.status='quarantined')`,
  id: 'q.id',
  sources: [
    { table: 'visit_questions', id: 'id' },
    { table: 'visit_period_policy', id: 'question_id' },
  ],
};

const refresh = (row: 'OLD' | 'NEW') => `
  DELETE FROM ${recentVisitTable} WHERE id=${row}.appointment;
  INSERT INTO ${recentVisitTable}(id,created_at,rank)
    SELECT appointment,created_at,rank FROM ${member}
    WHERE appointment=${row}.appointment
    ORDER BY rank DESC,source_rowid ASC LIMIT 1;`;
const groupTriggers = (['INSERT', 'DELETE'] as const).map(event => ({
  name: `${member}_group_${event.toLowerCase()}`,
  event,
  body: refresh(event === 'INSERT' ? 'NEW' : 'OLD'),
}));
export const recentVisitTriggers = [
  ...recentCatalogTriggerNames(index),
  ...groupTriggers.map(({ name }) => name),
];

/** A changed or removed winner falls back by one indexed read for its group.
 * Bootstrap schemas lacking canonical Visit policy must use the stock reader. */
export async function installRecentVisitIndex(tx: SqlExecutor) {
  const { rows } = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('visit_questions','visit_period_policy')",
  );
  if (rows.length !== 2) return;
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${recentVisitTable} (
    id TEXT PRIMARY KEY NOT NULL, created_at TEXT NOT NULL, rank TEXT NOT NULL
  ) WITHOUT ROWID`);
  await tx.execute(`CREATE INDEX IF NOT EXISTS ${recentVisitTable}_order
    ON ${recentVisitTable} (rank DESC,id COLLATE BINARY DESC)`);
  const current = await tx.execute(
    "SELECT count(*) AS installed FROM sqlite_master WHERE type='trigger' AND name IN (?,?)",
    groupTriggers.map(item => item.name),
  );
  if (current.rows[0]?.installed !== groupTriggers.length) {
    // A missing group projector cannot certify rows from an older partial fill.
    await tx.execute(`DELETE FROM ${recentVisitTable}`);
    const { rows: exists } = await tx.execute(
      "SELECT name FROM sqlite_master WHERE type='table' AND name IN (?,?)",
      [member, recentVisitFill],
    );
    for (const table of [member, recentVisitFill]) {
      if (exists.some(row => row.name === table))
        await tx.execute(`DELETE FROM ${table}`);
    }
  }
  await installRecentCatalogIndex(tx, index);
  await tx.execute(`CREATE INDEX IF NOT EXISTS ${member}_appointment_winner
    ON ${member} (appointment,rank DESC,source_rowid ASC)`);
  for (const { name, event, body } of groupTriggers)
    await tx.execute(`CREATE TRIGGER IF NOT EXISTS ${name}
      AFTER ${event} ON ${member} BEGIN ${body} END`);
}
export const advanceRecentVisitIndex = (
  tx: SqlExecutor,
  current: () => boolean,
) => advanceRecentCatalogIndex(tx, index, current);
