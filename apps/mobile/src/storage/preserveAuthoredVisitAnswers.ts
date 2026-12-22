import type { SqlExecutor } from '@orot/storage';

const stage = 'generated_material_authored_visit_stage';
const capture = 'generated_material_capture_authored_visit';
const active = 'generated_material_authored_visit_capture';
const authored = (payload: string) => `(
  json_extract(${payload},'$.sourceMethod') = 'manual_confirmed'
  OR json_extract(${payload},'$.editOrigin') = 'user_edit'
)`;

const detached = (payload: string) => `json_set(
  json_remove(${payload}, '$.questionSources', '$.automaticSource', '$.analysisKey'),
  '$.questionText', '',
  '$.sourceDeleted', json('true'),
  '$.provenance', json_object('origin', 'user_reported', 'sourceRecordIds', json('[]'))
)`;

/** The staging table and trigger stay installed, so that deleting generated
 * material does not change the schema under a listed report. The trigger
 * captures only while the marker row exists, which is never committed. */
export async function setupAuthoredVisitAnswerCapture(tx: SqlExecutor) {
  await tx.execute(`CREATE TABLE IF NOT EXISTS ${stage} (
    id TEXT NOT NULL, revision INTEGER NOT NULL,
    effective_at TEXT NOT NULL, recorded_at TEXT NOT NULL, ingested_at TEXT NOT NULL,
    payload_json TEXT NOT NULL, PRIMARY KEY(id, revision)
  ) WITHOUT ROWID`);
  await tx.execute(
    `CREATE TABLE IF NOT EXISTS ${active} (singleton INTEGER PRIMARY KEY CHECK(singleton = 1))`,
  );
  await tx.execute(`CREATE TRIGGER IF NOT EXISTS ${capture} BEFORE DELETE ON visit_question_records
    WHEN EXISTS (SELECT 1 FROM ${active}) BEGIN
    INSERT INTO ${stage}
    SELECT OLD.id, h.revision,
      coalesce(json_extract(h.payload_json,'$.effectiveAt'),OLD.effective_at),
      coalesce(json_extract(h.payload_json,'$.recordedAt'),OLD.recorded_at),
      coalesce(json_extract(h.payload_json,'$.ingestedAt'),OLD.ingested_at),
      ${detached('h.payload_json')}
    FROM visit_question_record_history h
    WHERE h.record_id=OLD.id AND ${authored('h.payload_json')};

    INSERT INTO ${stage}
    SELECT OLD.id,json_extract(OLD.payload_json,'$.revision'),
      OLD.effective_at,OLD.recorded_at,OLD.ingested_at,${detached('OLD.payload_json')}
    WHERE ${authored('OLD.payload_json')} AND NOT EXISTS (
      SELECT 1 FROM ${stage} s WHERE s.id=OLD.id
        AND s.revision=json_extract(OLD.payload_json,'$.revision')
    );
  END`);
}

/** Capture only rows actually reached by the deletion cascade. Staged rows and
 * the marker live in the encrypted database for this transaction only.
 * Answer bodies stay inside SQLite, including on rollback. */
export async function preserveAuthoredVisitAnswers(
  tx: SqlExecutor,
  remove: () => Promise<boolean>,
): Promise<boolean> {
  const tables = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type='table' AND name='visit_question_records'",
  );
  if (!tables.rows.length) return remove();

  await setupAuthoredVisitAnswerCapture(tx);
  await tx.execute(`INSERT INTO ${active} VALUES (1)`);
  const deleted = await remove();
  await tx.execute(`DELETE FROM ${active}`);
  if (deleted) {
    // The current-row insert records the newest authored revision in history.
    await tx.execute(`
      INSERT INTO visit_question_records(id,effective_at,recorded_at,ingested_at,payload_json)
      SELECT s.id,s.effective_at,s.recorded_at,s.ingested_at,s.payload_json FROM ${stage} s
      WHERE s.revision=(SELECT max(h.revision) FROM ${stage} h WHERE h.id=s.id)`);
    await tx.execute(`
      INSERT INTO visit_question_record_history(record_id,revision,payload_json)
      SELECT s.id,s.revision,s.payload_json FROM ${stage} s
      WHERE EXISTS (SELECT 1 FROM ${stage} h WHERE h.id=s.id AND h.revision>s.revision)`);
  } else if ((await tx.execute(`SELECT 1 FROM ${stage} LIMIT 1`)).rows.length) {
    throw new Error(
      'Material deletion changed official answers without a receipt.',
    );
  }
  await tx.execute(`DELETE FROM ${stage}`);
  return deleted;
}
