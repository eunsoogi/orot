import type { SqlDatabase } from '@orot/storage';

/** Use a real canonical row only as a template for a separately seeded
 * original legacy body. Its old optional-source shape is not a valid new
 * generation candidate. No existing result body is rewritten or granted a receipt. */
export async function seedLegacyDailyOriginal(
  database: SqlDatabase,
  templateId: string,
  state: 'missing' | 'malformed' | 'lineage',
) {
  const id = 'legacy-original-' + templateId;
  const { rows } = await database.execute(
    `SELECT r.created_at,r.model_name,r.result_json,d.identity_key,d.revision
      FROM symptom_summary_runs r JOIN daily_report_revisions d ON d.run_id=r.id
      JOIN daily_report_heads h ON h.active_run_id=d.run_id AND h.identity_key=d.identity_key AND h.revision=d.revision
      WHERE r.id=? AND h.deleted=0`,
    [templateId],
  );
  expect(rows).toHaveLength(1);
  const row = rows[0]!;
  const revision = Number(row.revision) + 1;
  const json =
    state === 'missing'
      ? "json_remove(?, '$.context.sourceSnapshot.records[0].occurrence')"
      : state === 'malformed'
        ? "json_set(?, '$.context.sourceSnapshot.records[0].occurrence', NULL)"
        : "json_set(?, '$.lineage[0].revision', 'invalid')";
  await database.transaction(async tx => {
    await tx.execute(
      `INSERT INTO symptom_summary_runs (id,created_at,model_name,result_json) VALUES (?,?,?,${json})`,
      [id, row.created_at!, row.model_name!, row.result_json!],
    );
    await tx.execute(
      'INSERT INTO daily_report_revisions (identity_key,revision,run_id) VALUES (?,?,?)',
      [row.identity_key!, revision, id],
    );
    await tx.execute(
      'UPDATE daily_report_heads SET active_run_id=?,revision=? WHERE identity_key=? AND active_run_id=?',
      [id, revision, row.identity_key!, templateId],
    );
    await tx.execute(
      "INSERT OR REPLACE INTO summary_period_policy (summary_id,status) VALUES (?, 'current')",
      [id],
    );
  });
  expect(await exactDailyFixtureState(database, id)).toMatchObject({
    sameTime: 1,
    marked: 0,
    receipt: 0,
  });
  return id;
}

/** Exact metadata and raw byte witness of the synthetic original. */
export async function exactDailyFixtureState(
  database: SqlDatabase,
  id: string,
) {
  const { rows } = await database.execute(
    `SELECT r.result_json, json_extract(r.result_json,'$.report.generatedAt')=r.created_at AS sameTime,
      EXISTS(SELECT 1 FROM conversation_invalid_summaries x WHERE x.id=r.id) AS marked,
      EXISTS(SELECT 1 FROM saved_report_source_edits e WHERE e.report_id=r.id AND e.report_kind='generated_summary') AS receipt
      FROM symptom_summary_runs r WHERE r.id=?`,
    [id],
  );
  expect(rows).toHaveLength(1);
  return rows[0]!;
}
