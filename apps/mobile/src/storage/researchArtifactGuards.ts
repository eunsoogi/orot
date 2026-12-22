import { replaceHealthPeriodTrigger } from './healthPeriodDependencies';
import type { SqlExecutor } from '@orot/storage';
import { completeSummaryDeletion } from './summaryDeletionPolicy';
import {
  markEditedSummaries,
  savedAnswer,
} from './conversationSourceWithdrawals';
import {
  recordReportSourceEdits,
  setupSavedReportSourceEdits,
} from './savedReportSourceEdits';
import { replaceTriggerDefinition } from './triggerDefinition';

/** Install guards whenever either parent or descendant catalog opens, in the same database transaction. */
export async function setupResearchArtifactGuards(tx: SqlExecutor) {
  const tables = await tx.execute(
    "SELECT name FROM sqlite_master WHERE type = 'table' AND name IN ('research_artifacts', 'research_artifact_sources', 'research_artifact_periods', 'symptom_summary_sources', 'symptom_summary_runs', 'conversation_artifact_sources', 'conversation_artifacts', 'conversation_artifact_sessions', 'conversation_completions', 'conversation_invalid_summaries', 'conversation_tool_dependencies', 'conversation_tool_events', 'visit_questions', 'agent_memory_removed_sources')",
  );
  const present = new Set(tables.rows.map(row => row.name));
  if (!present.has('research_artifacts')) return;
  await setupSavedReportSourceEdits(tx);
  if (present.has('conversation_artifact_sessions')) {
    await tx.execute(
      "CREATE TRIGGER IF NOT EXISTS research_session_removed AFTER DELETE ON conversation_artifact_sessions BEGIN DELETE FROM research_artifacts WHERE json_extract(snapshot_json, '$.originSession') = OLD.id; END",
    );
  }
  await tx.execute(
    'CREATE TABLE IF NOT EXISTS research_artifact_affected (root_id INTEGER NOT NULL, kind TEXT NOT NULL, id TEXT NOT NULL, PRIMARY KEY (root_id, kind, id))',
  );
  const edges = [
    ...(present.has('research_artifact_sources')
      ? [
          "UNION SELECT 'generated_research', 'research-' || r.artifact_id FROM research_artifact_sources r JOIN descendants d ON r.record_kind = d.kind AND r.record_id = d.id",
        ]
      : []),
    ...(present.has('symptom_summary_sources')
      ? [
          "UNION SELECT 'generated_summary', s.summary_id FROM symptom_summary_sources s JOIN descendants d ON s.record_kind = d.kind AND s.record_id = d.id",
        ]
      : []),
    ...(present.has('conversation_artifact_sources')
      ? [
          "UNION SELECT 'generated_conversation', c.artifact_id FROM conversation_artifact_sources c JOIN descendants d ON c.record_kind = d.kind AND c.record_id = d.id",
        ]
      : []),
  ].join(' ');
  await setupEditedResearch(tx, present, edges);
  const questions = present.has('visit_questions')
    ? `
    ${
      present.has('agent_memory_removed_sources')
        ? `INSERT INTO agent_memory_removed_sources (source_id)
      SELECT 'generated-artifact:' || p.kind || ':' || p.id FROM research_artifact_affected p
      WHERE p.root_id = OLD.id AND NOT EXISTS (SELECT 1 FROM agent_memory_removed_sources existing WHERE existing.source_id = 'generated-artifact:' || p.kind || ':' || p.id);`
        : ''
    }
    DELETE FROM visit_question_records WHERE EXISTS (SELECT 1 FROM json_each(visit_question_records.payload_json, '$.questionSources') snapshot, json_each(snapshot.value, '$.generatedArtifactSources') s JOIN research_artifact_affected p ON json_extract(s.value, '$.kind') = p.kind AND json_extract(s.value, '$.id') = p.id WHERE p.root_id = OLD.id);
    DELETE FROM visit_questions WHERE EXISTS (SELECT 1 FROM json_each(visit_questions.payload_json, '$.generatedArtifactSources') s JOIN research_artifact_affected p ON json_extract(s.value, '$.kind') = p.kind AND json_extract(s.value, '$.id') = p.id WHERE p.root_id = OLD.id);`
    : '';
  for (const event of ['DELETE', 'UPDATE'] as const) {
    const name = `research_artifact_${event.toLowerCase()}_descendants`;
    const when =
      event === 'UPDATE'
        ? 'WHEN OLD.id IS NOT NEW.id OR OLD.snapshot_json IS NOT NEW.snapshot_json'
        : '';
    await replaceHealthPeriodTrigger(
      tx,
      `CREATE TRIGGER ${name} AFTER ${event} ON research_artifacts ${when} BEGIN
      ${event === 'UPDATE' ? 'INSERT INTO research_artifact_invalid (id) SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM research_artifact_invalid WHERE id = OLD.id);' : ''}
      DELETE FROM research_artifact_affected WHERE root_id = OLD.id;
      INSERT INTO research_artifact_affected (root_id, kind, id)
        WITH RECURSIVE descendants(kind, id) AS (SELECT 'generated_research', 'research-' || OLD.id ${edges}) SELECT OLD.id, kind, id FROM descendants;
      ${present.has('conversation_tool_dependencies') && present.has('conversation_tool_events') ? 'DELETE FROM conversation_tool_events WHERE EXISTS (SELECT 1 FROM conversation_tool_dependencies t JOIN research_artifact_affected a ON a.kind = t.record_kind AND a.id = t.record_id AND a.root_id = OLD.id WHERE t.session_id = conversation_tool_events.session_id AND t.run_id = conversation_tool_events.run_id AND t.call_id = conversation_tool_events.call_id);' : ''}
      ${questions}
      ${present.has('symptom_summary_runs') ? `DELETE FROM symptom_summary_runs WHERE ${completeSummaryDeletion} AND id IN (SELECT id FROM research_artifact_affected WHERE root_id = OLD.id AND kind = 'generated_summary');` : ''}
      ${present.has('conversation_artifacts') ? "DELETE FROM conversation_artifacts WHERE id IN (SELECT id FROM research_artifact_affected WHERE root_id = OLD.id AND kind = 'generated_conversation');" : ''}
      DELETE FROM research_artifacts WHERE id IN (SELECT CAST(substr(id, 10) AS INTEGER) FROM research_artifact_affected WHERE root_id = OLD.id AND kind = 'generated_research' AND id != 'research-' || OLD.id);
      ${present.has('research_artifact_sources') ? "DELETE FROM research_artifact_sources WHERE artifact_id IN (SELECT CAST(substr(id, 10) AS INTEGER) FROM research_artifact_affected WHERE root_id = OLD.id AND kind = 'generated_research');" : ''}
      ${present.has('research_artifact_periods') ? "DELETE FROM research_artifact_periods WHERE artifact_id IN (SELECT CAST(substr(id, 10) AS INTEGER) FROM research_artifact_affected WHERE root_id = OLD.id AND kind = 'generated_research');" : ''}
      DELETE FROM research_artifact_affected WHERE root_id = OLD.id;
    END`,
    );
  }
}

/** A receipt on a research result, or on a saved AI result that research was
 * built on, passes to everything built on it. The saved text of the whole
 * chain stays; each result is closed to new use, and uncommitted answers and
 * the tool calls that read the chain are removed as before. */
async function setupEditedResearch(
  tx: SqlExecutor,
  present: ReadonlySet<unknown>,
  edges: string,
) {
  if (!present.has('research_artifact_sources')) return;
  const lineage = (kind: string) =>
    `WITH RECURSIVE descendants(kind, id) AS (SELECT NEW.report_kind, NEW.report_id ${edges}) SELECT id FROM descendants WHERE kind = '${kind}'`;
  const answers = lineage('generated_conversation');
  const statements = [
    present.has('conversation_tool_dependencies') &&
      present.has('conversation_tool_events') &&
      `DELETE FROM conversation_tool_events WHERE (session_id, run_id, call_id) IN (
        WITH RECURSIVE descendants(kind, id) AS (SELECT NEW.report_kind, NEW.report_id ${edges})
        SELECT t.session_id, t.run_id, t.call_id FROM conversation_tool_dependencies t
        JOIN descendants d ON t.record_id = d.id AND t.record_kind = d.kind);`,
    recordReportSourceEdits(
      'generated_research',
      lineage('generated_research'),
    ),
    ...(present.has('conversation_artifacts') &&
    present.has('conversation_completions') &&
    present.has('conversation_artifact_sources')
      ? [
          `DELETE FROM conversation_artifacts WHERE id IN (${answers}) AND NOT ${savedAnswer('conversation_artifacts.id')};`,
          recordReportSourceEdits('generated_conversation', answers),
        ]
      : []),
    present.has('conversation_invalid_summaries') &&
      present.has('symptom_summary_sources') &&
      markEditedSummaries(lineage('generated_summary')),
  ].filter(Boolean);
  await replaceTriggerDefinition(
    tx,
    `CREATE TRIGGER research_report_source_edited AFTER INSERT ON saved_report_source_edits
    WHEN NEW.closed = 1 AND (NEW.report_kind = 'generated_research' OR EXISTS (
      SELECT 1 FROM research_artifact_sources WHERE record_kind = NEW.report_kind AND record_id = NEW.report_id)) BEGIN
    ${statements.join('\n    ')} END`,
  );
}
