import {
  builtOnReplacedDaily,
  callInBasis,
  CARRIED_SUMMARY_SOURCES_TABLE as sources,
  inSummaryBasis,
  replacedDailyVersion,
} from './carriedSummaryCitations';
import {
  reportSourceEdited,
  SAVED_REPORT_SOURCE_EDITS,
} from './savedReportSourceEdits';

const used = (kinds: readonly string[], condition: string) =>
  `EXISTS (SELECT 1 FROM ${sources} c WHERE c.pending = 0
    AND c.kind IN (${kinds.map(kind => `'${kind}'`).join(', ')}) AND ${condition})`;
const conversation = ['turn', 'question', 'call'];
const answer = (id: string) => inSummaryBasis("'generated_conversation'", id);
const report = (id: string) => inSummaryBasis("'generated_summary'", id);
const web = (id: string) => inSummaryBasis("'generated_research'", id);
const call = (id: string) => inSummaryBasis(`'${callInBasis}'`, id);
/** A `question` is a turn whose answer was left out, so only its removal counts. */
const turn = (id: string) =>
  `(${used(['question'], `c.id = ${id}`)} OR ${answer(id)})`;
const visitTitle = (row: string) =>
  `CASE WHEN json_valid(${row}.payload_json) THEN json_extract(${row}.payload_json, '$.calendarEventSnapshot.title') END`;

/** The deletion marks of saved results name them by this prefix. */
const resultMark = 'generated-artifact:';
const marked = `NEW.source_id GLOB '${resultMark}*' AND EXISTS (SELECT 1 FROM ${sources} b
      WHERE b.kind = 'basis' AND b.id = substr(NEW.source_id, ${resultMark.length + 1}))`;

/** Each trigger names the table whose change deletes a source, or closes to
 * models a source or anything that a source was built on. All of them run in
 * the transaction of that change, so the text is gone before any later read.
 * They follow the reasons of readClosedIn. */
export function carriedSummaryTriggers(
  present: ReadonlySet<unknown>,
  erase: string,
) {
  const research = present.has('research_artifact_sources');
  /** A source, or something it was built on, belongs to the conversation. */
  const inSession = (id: string) =>
    `(${used(conversation, `c.session_id = ${id}`)}
      OR EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.session_id = ${id} AND ${answer('a.id')})
      OR EXISTS (SELECT 1 FROM conversation_voice_end_markers m WHERE m.session_id = ${id} AND ${call('m.id')})${
        research
          ? `
      OR EXISTS (SELECT 1 FROM research_artifacts r WHERE ${web("'research-' || r.id")}
        AND json_extract(r.snapshot_json, '$.originSession') = ${id})`
          : ''
      })`;
  const closedPeriod = `NEW.closed = 1 AND ${inSummaryBasis('NEW.report_kind', 'NEW.report_id')}`;
  return (
    [
      ['turn_removed', 'DELETE', 'conversation_artifacts', turn('OLD.id')],
      [
        'turn_deleted',
        'INSERT',
        'conversation_deleted_artifacts',
        turn('NEW.id'),
      ],
      [
        'turn_rewritten',
        'INSERT',
        'conversation_invalid_parents',
        turn('NEW.id'),
      ],
      // The deletion of some questions leaves no mark on the answer.
      [
        'turn_changed',
        'UPDATE',
        'conversation_artifacts',
        `OLD.result_json IS NOT NEW.result_json AND ${turn('OLD.id')}`,
      ],
      [
        'turn_withdrawn',
        'INSERT',
        'conversation_artifact_withdrawn_sources',
        answer('NEW.artifact_id'),
      ],
      [
        'turn_reopened',
        'UPDATE',
        'conversation_requests',
        `(NEW.status <> 'completed' OR NEW.input_json IS NOT NULL) AND ${used(['turn', 'question'], 'c.id = NEW.id')}`,
      ],
      [
        'request_source_removed',
        'INSERT',
        'conversation_request_removed_sources',
        `EXISTS (SELECT 1 FROM conversation_request_sources x WHERE x.source_id = NEW.id AND ${answer('x.request_id')})`,
      ],
      [
        'result_closed',
        'INSERT',
        SAVED_REPORT_SOURCE_EDITS,
        `${inSummaryBasis('NEW.report_kind', 'NEW.report_id')}
      AND NOT ${builtOnReplacedDaily('NEW.report_kind', 'NEW.report_id', research)}`,
      ],
      ['period_closed', 'INSERT', 'saved_period_record_marks', closedPeriod],
      ['period_edited', 'UPDATE', 'saved_period_record_marks', closedPeriod],
      ['result_deleted', 'INSERT', 'source_deletion_tombstones', marked],
      // A receipt adds this mark too, and result_closed decides about that.
      [
        'result_revoked',
        'INSERT',
        'agent_memory_removed_sources',
        `${marked} AND NOT EXISTS (SELECT 1 FROM ${SAVED_REPORT_SOURCE_EDITS} e
        WHERE NEW.source_id = '${resultMark}' || e.report_kind || ':' || e.report_id)`,
      ],
      [
        'call_removed',
        'DELETE',
        'conversation_voice_observed_captions',
        `(${used(['call'], 'c.id = OLD.marker_id AND c.session_id = OLD.session_id')} OR ${call('OLD.marker_id')})`,
      ],
      [
        'session_hidden',
        'UPDATE',
        'conversation_artifact_sessions',
        `(NEW.hidden <> 0 OR OLD.id IS NOT NEW.id OR OLD.generation IS NOT NEW.generation) AND ${inSession('OLD.id')}`,
      ],
      [
        'session_removed',
        'DELETE',
        'conversation_artifact_sessions',
        inSession('OLD.id'),
      ],
      [
        'session_retired',
        'INSERT',
        'conversation_artifact_removed_sessions',
        inSession('NEW.id'),
      ],
      [
        'conversation_cleared',
        'UPDATE',
        'conversation_artifact_generation',
        `OLD.generation IS NOT NEW.generation AND (${used(conversation, '1')}
        OR ${used(['basis'], "c.id NOT GLOB 'generated_summary:*'")})`,
      ],
      ['report_removed', 'DELETE', 'symptom_summary_runs', report('OLD.id')],
      // The receipt of an edited or replaced report comes before this mark.
      [
        'report_closed',
        'INSERT',
        'conversation_invalid_summaries',
        `${report('NEW.id')} AND NOT ${reportSourceEdited('generated_summary', 'NEW.id')}`,
      ],
      // The marker of a replaced version is skipped. The marker of the current
      // version also counts for an older one of its day that was read before.
      [
        'daily_closed',
        'INSERT',
        'conversation_invalid_summaries',
        `NOT ${replacedDailyVersion('NEW.id')} AND ${used(
          ['daily'],
          `(c.id = NEW.id OR c.id IN (SELECT version.run_id FROM daily_report_revisions version
        JOIN daily_report_revisions closed ON closed.identity_key = version.identity_key WHERE closed.run_id = NEW.id))`,
        )}`,
      ],
      [
        'research_removed',
        'DELETE',
        'research_artifacts',
        web("'research-' || OLD.id"),
      ],
      [
        'research_rewritten',
        'INSERT',
        'research_artifact_invalid',
        web("'research-' || NEW.id"),
      ],
      [
        'recap_removed',
        'DELETE',
        'recap_results',
        used(['recap'], 'c.id = OLD.recording_id'),
      ],
      [
        'visit_removed',
        'DELETE',
        'appointments',
        used(['visit'], 'c.id = OLD.id'),
      ],
      [
        'visit_changed',
        'UPDATE',
        'appointments',
        `(OLD.id IS NOT NEW.id OR OLD.effective_at IS NOT NEW.effective_at OR ${visitTitle('OLD')} IS NOT ${visitTitle('NEW')})
      AND ${used(['visit'], 'c.id = OLD.id')}`,
      ],
    ] as const
  )
    .filter(([, , table]) => present.has(table))
    .map(
      ([name, event, table, when]) =>
        `CREATE TRIGGER carried_summary_${name} AFTER ${event} ON ${table} WHEN ${when} ${erase}`,
    );
}
