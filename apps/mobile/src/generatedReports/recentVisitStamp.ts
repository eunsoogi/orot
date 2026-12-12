import type { SqlExecutor } from '@orot/storage';
import type { RecentMaterialRow } from './catalog';
import type { GeneratedReportRow } from './types';
import { rememberRecentVisitStamp } from './catalogRowOwner';

/** Capture only the bounded visible group keys, but all members within each
 * selected group, including quarantined ones that the detail must evaluate. */
export async function stampRecentVisitRows(
  tx: SqlExecutor,
  rows: readonly RecentMaterialRow[],
) {
  const visits = rows.filter(
    (row): row is GeneratedReportRow => row.origin === 'visit',
  );
  if (!visits.length) return;
  const tables = new Set(
    (
      await tx.execute(
        "SELECT name FROM sqlite_master WHERE type='table' AND name IN ('visit_question_revisions','visit_period_policy','conversation_artifact_generation')",
      )
    ).rows.map(row => row.name),
  );
  if (tables.size !== 3) return;
  const [epoch] = (
    await tx.execute(
      'SELECT generation FROM conversation_artifact_generation WHERE singleton=1',
    )
  ).rows;
  const generation = epoch?.generation;
  if (
    typeof generation !== 'number' ||
    !Number.isSafeInteger(generation) ||
    generation < 0
  )
    return;
  const members = (
    await tx.execute(
      `SELECT json_extract(q.payload_json,'$.appointmentId') AS appointment,
         q.id, v.revision,
         (SELECT json_group_array(json_array(revision,status)) FROM (
           SELECT revision,status FROM visit_period_policy WHERE question_id=q.id
           ORDER BY revision COLLATE BINARY
         )) AS policy
       FROM visit_questions q LEFT JOIN visit_question_revisions v ON v.question_id=q.id
       WHERE CASE WHEN json_valid(q.payload_json) THEN json_extract(q.payload_json,'$.appointmentId') END
         IN (SELECT value FROM json_each(?))
       ORDER BY appointment COLLATE BINARY, q.id COLLATE BINARY LIMIT 513`,
      [JSON.stringify(visits.map(row => row.id))],
    )
  ).rows;
  if (members.length > 512) return;
  for (const visit of visits) {
    const exact = members.filter(member => member.appointment === visit.id);
    if (
      !exact.length ||
      exact.some(
        member =>
          typeof member.id !== 'string' ||
          !member.id ||
          typeof member.revision !== 'number' ||
          !Number.isSafeInteger(member.revision) ||
          member.revision < 1 ||
          typeof member.policy !== 'string',
      )
    )
      continue;
    rememberRecentVisitStamp(
      visit,
      JSON.stringify([
        generation,
        exact.map(({ id, revision, policy }) => [id, revision, policy]),
      ]),
    );
  }
}
