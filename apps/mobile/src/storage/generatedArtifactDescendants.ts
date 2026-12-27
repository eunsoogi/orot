type SavedResult = 'generated_summary' | 'generated_conversation';

/** Select every descendant of one kind across both artifact catalogs. Run it
 * before source edges are removed. */
const generatedDescendants = (
  kind: SavedResult,
  rootKind: SavedResult,
  rootId: string,
) => `WITH RECURSIVE descendants(kind, id) AS (
    SELECT '${rootKind}', ${rootId}
    UNION SELECT 'generated_summary', s.summary_id FROM symptom_summary_sources s JOIN descendants d ON s.record_kind = d.kind AND s.record_id = d.id
    UNION SELECT 'generated_conversation', c.artifact_id FROM conversation_artifact_sources c JOIN descendants d ON c.record_kind = d.kind AND c.record_id = d.id
  ) SELECT id FROM descendants WHERE kind = '${kind}' AND NOT (kind = '${rootKind}' AND id = ${rootId})`;

export const generatedSummaryDescendants = (
  rootKind: SavedResult,
  rootId = 'OLD.id',
) => generatedDescendants('generated_summary', rootKind, rootId);

export const generatedConversationDescendants = (
  rootKind: SavedResult,
  rootId = 'OLD.id',
) => generatedDescendants('generated_conversation', rootKind, rootId);
