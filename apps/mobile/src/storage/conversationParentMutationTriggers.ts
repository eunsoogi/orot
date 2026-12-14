// Keep edges until the recursive query has selected every descendant, even when recursive triggers are disabled.
export const conversationArtifactDescendants = `WITH RECURSIVE descendants(id) AS (
    SELECT artifact_id FROM conversation_artifact_sources WHERE record_kind = 'generated_conversation' AND record_id = OLD.id
    UNION SELECT s.artifact_id FROM conversation_artifact_sources s JOIN descendants d ON s.record_kind = 'generated_conversation' AND s.record_id = d.id
  ) SELECT id FROM descendants`;

/** Both storage installation and read-only ownership proof share the exact SQL. */
export const conversationParentMutationTriggers = (
  [
    ['DELETE', ''],
    [
      'UPDATE',
      'WHEN OLD.id IS NOT NEW.id OR OLD.session_id IS NOT NEW.session_id OR OLD.created_at IS NOT NEW.created_at OR OLD.result_json IS NOT NEW.result_json',
    ],
  ] as const
).map(
  ([event, condition]) =>
    `CREATE TRIGGER IF NOT EXISTS conversation_parent_${event.toLowerCase()} AFTER ${event} ON conversation_artifacts ${condition} BEGIN
      INSERT INTO conversation_invalid_parents (id) SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM conversation_invalid_parents WHERE id = OLD.id);
      ${event === 'DELETE' ? 'INSERT INTO conversation_deleted_artifacts (id) SELECT OLD.id WHERE NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts WHERE id = OLD.id);' : ''}
      INSERT INTO conversation_deleted_artifacts (id) SELECT DISTINCT d.id FROM (${conversationArtifactDescendants}) d WHERE NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id = d.id);
      DELETE FROM conversation_artifacts WHERE id IN (${conversationArtifactDescendants});
      DELETE FROM conversation_artifact_sources WHERE NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = artifact_id);
      DELETE FROM conversation_artifact_periods WHERE NOT EXISTS (SELECT 1 FROM conversation_artifacts a WHERE a.id = artifact_id); END`,
);
