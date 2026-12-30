import type { WorkflowOperationIdentity } from '@orot/agent-runtime';
import type { SqlDatabase, SqlExecutor, SqlValue } from '@orot/storage';
import { stableJson } from '../aiFeatures/integration/evidenceUtils';

type Row = Record<string, SqlValue>;
// Structural corruption is rejected before source adapters see stored references.
function validReference(value: unknown) {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const ref = value as Record<string, unknown>;
  return (
    [
      'personal_record',
      'reviewed_memory',
      'generated_artifact',
      'external_medical',
    ].includes(String(ref.sourceKind)) &&
    ['sourceId', 'sourceRevision', 'evidenceId', 'evidenceRevision'].every(
      key => typeof ref[key] === 'string' && ref[key].length > 0,
    ) &&
    ['reviewed', 'unreviewed', 'unknown'].includes(String(ref.reviewState)) &&
    (ref.effectiveTime === null || typeof ref.effectiveTime === 'string') &&
    Object.hasOwn(ref, 'locator')
  );
}
/** Read a private prepared input of the live owner. Never returns a dispatch intent or result. */
export function preparedConversationOperation(input: {
  database: SqlDatabase;
  live(sql: SqlExecutor): Promise<boolean>;
  row(
    sql: SqlExecutor,
    identity: WorkflowOperationIdentity,
  ): Promise<Row | undefined>;
  /** A completed input may be reconstructed but never dispatched by this read. */
  includeCompleted?: true;
}) {
  return async (
    operationId: string,
  ): Promise<WorkflowOperationIdentity | undefined> => {
    if (
      typeof operationId !== 'string' ||
      !operationId ||
      operationId.length > 300
    )
      return undefined;
    let snapshot: Row | undefined;
    const lookup: WorkflowOperationIdentity = {
      operationId,
      input: '',
      evidenceReferences: [],
    };
    await input.database.transaction(async sql => {
      if (!(await input.live(sql))) return;
      const candidate = await input.row(sql, lookup);
      if (
        (candidate?.status !== 'ready' &&
          !(input.includeCompleted && candidate?.status === 'completed')) ||
        (candidate.purpose !== null &&
          candidate.purpose !== undefined &&
          candidate.purpose !== 'preview_review') ||
        typeof candidate.input !== 'string' ||
        typeof candidate.refs !== 'string' ||
        !Number.isSafeInteger(candidate.revision) ||
        Number(candidate.revision) < 0
      )
        return;
      snapshot = candidate;
    });
    if (!snapshot) return undefined;
    try {
      const refs: unknown = JSON.parse(String(snapshot.refs));
      if (
        !Array.isArray(refs) ||
        refs.some(ref => !validReference(ref)) ||
        stableJson(refs) !== snapshot.refs
      )
        return undefined;
      return {
        ...(snapshot.purpose === 'preview_review'
          ? { purpose: 'preview_review' as const }
          : {}),
        operationId,
        input: String(snapshot.input),
        evidenceReferences: refs,
      };
    } catch {
      return undefined;
    }
  };
}
