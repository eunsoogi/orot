import type { SqlDatabase } from '@orot/storage';

const cites = (kind: string, id: string) =>
  `EXISTS (SELECT 1 FROM json_each(record_json, '$.meta.provenance.sourceReferences') s WHERE json_extract(s.value, '$.kind') = '${kind}' AND json_extract(s.value, '$.id') = ${id})`;
const forget = (kind: string, id: string) =>
  `BEGIN DELETE FROM agent_memory_records WHERE ${cites(kind, id)}; END`;
/** The triggers of earlier builds that deleted a memory with its source. */
export const deletingTriggers = [
  `memory_history_source_removed AFTER DELETE ON manual_history_entries ${forget('manual_history', 'OLD.id')}`,
  `memory_history_source_changed AFTER UPDATE ON manual_history_entries WHEN OLD.payload_json IS NOT NEW.payload_json ${forget('manual_history', 'OLD.id')}`,
  `memory_history_source_superseded AFTER INSERT ON manual_history_entries WHEN NEW.supersedes_id IS NOT NULL ${forget('manual_history', 'NEW.supersedes_id')}`,
  `memory_conversation_source_removed AFTER DELETE ON conversation_artifacts ${forget('conversation_user_statement', 'OLD.id')}`,
  `memory_conversation_source_changed AFTER UPDATE ON conversation_artifacts WHEN OLD.result_json IS NOT NEW.result_json ${forget('conversation_user_statement', 'OLD.id')}`,
  `memory_conversation_source_hidden AFTER UPDATE OF hidden ON conversation_artifact_sessions WHEN NEW.hidden = 1
    BEGIN DELETE FROM agent_memory_records WHERE EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.session_id = NEW.id AND ${cites('conversation_user_statement', 'a.id')}); END`,
  `visit_question_period_question_deleted AFTER DELETE ON visit_questions BEGIN
    DELETE FROM agent_memory_records WHERE json_extract(record_json, '$.meta.memoryKey') = 'visit-question-review:' || json_extract(OLD.payload_json, '$.appointmentId');
    DELETE FROM visit_question_periods WHERE question_id = OLD.id; END`,
];
export const nameOf = (trigger: string) =>
  trigger.slice(0, trigger.indexOf(' '));

export const schema = async (db: SqlDatabase) =>
  (await db.execute('SELECT name, sql FROM sqlite_master ORDER BY name')).rows;
/** Give the database the schema with which the previous build left it. */
export async function asBefore(db: SqlDatabase) {
  const added = (await schema(db)).filter(row =>
    /\bsaved_memory_\w/.test(String(row.sql)),
  );
  // One commit. Alone, each of the statements waits for the disk.
  await db.transaction(async tx => {
    for (const type of ['TRIGGER', 'TABLE'])
      for (const { name, sql } of added)
        if (String(sql).startsWith(`CREATE ${type}`))
          await tx.execute(`DROP ${type} ${name}`);
    for (const trigger of deletingTriggers) {
      await tx.execute(`DROP TRIGGER IF EXISTS ${nameOf(trigger)}`);
      await tx.execute(`CREATE TRIGGER ${trigger}`);
    }
  });
}
