import type { SqlDatabase } from '@orot/storage';
import { selectConversationPossibilityOriginal } from '../storage/readConversationPossibilityOriginal';
import { createReadOnlyPeriodValidation } from '../storage/readOnlyPeriodValidation';
import {
  projectConversationPossibility,
  projectTypedPossibilityReport,
} from './conversationReportEvidence';
import {
  holdSelectedPossibilityAdmission,
  type SelectedPossibilityAdmission,
} from './selectedPossibilityAdmission';

export type OverviewPossibilityOriginalStamp = Readonly<{
  artifactId: string;
  createdAt: string;
}>;
type Lease = Readonly<{ id: string; version: number }>;

/** Only consider persisted typed completions from the exact attached session.
 * Archive prose, catalog labels, and reports from previous sessions are not authority. */
const latestOwned = `SELECT a.id, a.created_at FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.version=? AND s.hidden=0
  JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
  WHERE a.session_id=? AND
    CASE WHEN json_valid(a.result_json)
      THEN json_type(a.result_json, '$.possibilityOriginal') IS NOT NULL
        OR (? = 'overview' AND json_type(a.result_json, '$.possibilityOverviewOriginal') IS NOT NULL)
      ELSE 0 END
  ORDER BY a.created_at DESC, a.id DESC LIMIT 1`;

export async function readLatestOwnedPossibility(
  database: SqlDatabase,
  lease: Lease,
  signal: AbortSignal,
  admission: SelectedPossibilityAdmission,
  live?: OverviewPossibilityOriginalStamp,
  observeExactOriginal?: (
    raw: string,
    stamp: OverviewPossibilityOriginalStamp,
  ) => void,
  presentation: 'strict' | 'overview' = 'strict',
) {
  const proof = holdSelectedPossibilityAdmission(database, signal, admission);
  if (!proof) throw new Error('Report owner is unavailable.');
  const selected = async () => {
    const result: {
      value: Awaited<ReturnType<typeof selectConversationPossibilityOriginal>>;
      located: boolean;
    } = { value: null, located: false };
    await database.transaction(async tx => {
      if (!proof.current()) return;
      const row = live
        ? { id: live.artifactId, created_at: live.createdAt }
        : (
            await tx.execute(latestOwned, [
              lease.version,
              lease.id,
              presentation,
            ])
          ).rows[0];
      if (!row || !proof.current()) return;
      result.located = true;
      if (typeof row.id !== 'string' || typeof row.created_at !== 'string')
        return;
      result.value = await selectConversationPossibilityOriginal(
        tx,
        database,
        { artifactId: row.id, createdAt: row.created_at, lease },
        proof.current,
        createReadOnlyPeriodValidation(tx),
        presentation,
      );
    });
    return result;
  };
  let keep = false;
  try {
    if (!(await proof.confirm()))
      throw new Error('Report owner is unavailable.');
    const first = await selected();
    if (!(await proof.confirm())) throw new Error('Report owner was retired.');
    const last = await selected();
    if (!proof.renderCurrent()) throw new Error('Report owner was retired.');
    if (!first.located && !last.located) return null;
    if (!last.value || !first.value || first.value.raw !== last.value.raw)
      throw new Error('The exact stored report could not be confirmed.');
    // Local callers may compare exact retained provenance between proofs.
    // The display projection never includes stored source payloads.
    observeExactOriginal?.(last.value.raw, {
      artifactId: last.value.original.id,
      createdAt: last.value.original.createdAt,
    });
    keep = true;
    return projectConversationPossibility(
      last.value.original,
      lease.version,
      projectTypedPossibilityReport(last.value.result),
      proof.renderCurrent,
    );
  } finally {
    if (!keep) proof.dispose();
  }
}
