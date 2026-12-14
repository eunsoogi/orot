import type { SqlExecutor } from '@orot/storage';
import type { RecentMaterialRow } from './catalog';
import type { GeneratedReportRow } from './types';
import { rememberRecentVisitStamp } from './catalogRowOwner';

// A group with hidden members can still be read, but a visible subset
// cannot authorize deleting the entire appointment group from Recent.
const visibleGroups = new WeakMap<object, string>();
export const visibleVisitVersion = (row: object) => visibleGroups.get(row);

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
  const { rows: schema } = await tx.execute(
    `SELECT schema_version, name FROM pragma_schema_version
     CROSS JOIN main.sqlite_master WHERE type='table'
       AND name IN ('visit_question_revisions','visit_period_policy','conversation_artifact_generation')`,
  );
  const tables = new Set(schema.map(row => row.name));
  if (
    !tables.has('visit_question_revisions') ||
    !tables.has('conversation_artifact_generation')
  )
    return;
  const hasPolicy = tables.has('visit_period_policy');
  const cookie = schema[0]?.schema_version;
  if (
    !hasPolicy &&
    (typeof cookie !== 'number' ||
      !Number.isSafeInteger(cookie) ||
      cookie <= 0 ||
      schema.some(row => row.schema_version !== cookie))
  )
    return;
  const [epoch] = (
    await tx.execute(
      'SELECT generation FROM main.conversation_artifact_generation WHERE singleton=1',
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
         ${
           hasPolicy
             ? `(SELECT json_group_array(json_array(revision,status)) FROM (
                SELECT revision,status FROM main.visit_period_policy WHERE question_id=q.id
                ORDER BY revision COLLATE BINARY
              )) AS policy, EXISTS(SELECT 1 FROM main.visit_period_policy WHERE question_id=q.id AND status='quarantined') AS hidden`
             : `json_extract(q.payload_json,'$.id') AS storedId,
              json_type(q.payload_json,'$.healthContextSources') IS NULL AS noPeriod`
         }
       FROM main.visit_questions q LEFT JOIN main.visit_question_revisions v ON v.question_id=q.id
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
      (!hasPolicy &&
        (!visit.id ||
          visit.id !== visit.id.trim() ||
          visit.key !== `visit:${visit.id}`)) ||
      exact.some(
        member =>
          typeof member.id !== 'string' ||
          !member.id ||
          typeof member.revision !== 'number' ||
          !Number.isSafeInteger(member.revision) ||
          member.revision < 1 ||
          (hasPolicy
            ? typeof member.policy !== 'string'
            : member.noPeriod !== 1 ||
              member.id !== member.storedId ||
              member.id !== member.id.trim()),
      )
    )
      continue;
    if (!hasPolicy || exact.every(member => member.hidden === 0))
      visibleGroups.set(
        visit,
        JSON.stringify(exact.map(({ id, revision }) => [id, revision])),
      );
    rememberRecentVisitStamp(
      visit,
      JSON.stringify(
        hasPolicy
          ? [
              generation,
              exact.map(({ id, revision, policy }) => [id, revision, policy]),
            ]
          : // Absence is not equivalent to an existing table with no policy rows.
            // All members of the exact appointment group must be period-free.
            [
              'legacy-no-policy',
              cookie,
              generation,
              exact.map(({ id, revision }) => [id, revision]),
            ],
      ),
    );
  }
}
