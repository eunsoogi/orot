import {
  removedRecordReferencePredicate,
  SOURCE_DELETION_TOMBSTONES_TABLE,
} from './sourceDeletionReferences';

const questions = 'visit_questions';

/** Everything the person changes on a saved question, with its save times.
 * Its citations, provenance and generation are not part of it. */
const withoutEdit = (payload: string) =>
  `json_remove(${payload}, '$.questionText', '$.rationale', '$.priority', '$.position',
    '$.recordedAt', '$.ingestedAt', '$.reviewState')`;

/** The guards that keep deleted evidence out of the prepared questions. A kept
 * question still names its deleted source, so a write passes only when the
 * same row is stored and keeps everything it names. The insert guard also runs
 * for a save over a stored row, so it looks for that row. A new question may
 * name a source that was deleted after the model read it: it is saved for the
 * person, and naming that source keeps it out of every new use. A deleted
 * question itself never comes back. */
export function visitQuestionGuardDefinitions() {
  const removed = removedRecordReferencePredicate('visit_question', 'NEW.payload_json', 'NEW.id');
  const definition = (operation: string, event: string, kept: string) => {
    const name = `${questions}_reject_removed_reference_${operation}`;
    return {
      name,
      sql: `CREATE TRIGGER ${name}
       BEFORE ${event} ON ${questions} WHEN ${removed} AND NOT ${kept}
       BEGIN SELECT RAISE(ABORT, 'Deleted evidence cannot be reinserted.'); END`,
    };
  };
  const next = withoutEdit('NEW.payload_json');
  return [
    definition(
      'insert',
      'INSERT',
      `EXISTS (SELECT 1 FROM ${questions} stored WHERE stored.id = NEW.id
         AND ${withoutEdit('stored.payload_json')} IS ${next})
       AND (EXISTS (SELECT 1 FROM ${questions} stored WHERE stored.id = NEW.id)
         OR EXISTS (SELECT 1 FROM ${SOURCE_DELETION_TOMBSTONES_TABLE} WHERE source_id = NEW.id))`,
    ),
    definition(
      'update',
      'UPDATE OF id, payload_json',
      `(OLD.id IS NEW.id AND ${withoutEdit('OLD.payload_json')} IS ${next})`,
    ),
  ];
}
