import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  conversationCatalogArtifactPredicate,
  conversationCatalogExclusions,
} from './conversationCatalogExclusions';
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

/** An older stored answer can be catalog-visible without a typed display
 * receipt. Only the currently proven owner can distinguish it from absence;
 * this identity-only read never parses the answer or grants render authority. */
async function hasUnconfirmedOwnedPossibility(tx: SqlExecutor, lease: Lease) {
  const excludedTable = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [conversationCatalogExclusions],
  );
  const visible = excludedTable.rows.length
    ? `AND NOT EXISTS (SELECT 1 FROM ${conversationCatalogExclusions} e WHERE e.artifact_id=a.id)`
    : '';
  const { rows } = await tx.execute(
    `SELECT 1 FROM conversation_artifacts a
     JOIN conversation_completions c ON c.message_id=a.id AND c.request_id=a.id AND c.session_id=a.session_id
     JOIN conversation_requests r ON r.id=c.request_id AND r.session_id=a.session_id AND r.created_at=a.created_at
     JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.version=r.session_version
     JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
     WHERE s.id=? AND s.version=? AND s.hidden=0
       AND r.status='completed' AND r.input_json IS NULL AND r.interruption_reason IS NULL
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id=a.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=a.id)
       AND (${conversationCatalogArtifactPredicate}) ${visible}
     LIMIT 1`,
    [lease.id, lease.version],
  );
  return rows.length === 1;
}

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
      if (!proof.current()) return;
      if (!row) {
        if (presentation === 'overview')
          result.located =
            (await hasUnconfirmedOwnedPossibility(tx, lease)) &&
            proof.current();
        return;
      }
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
    if (
      admission.overviewContinuity &&
      (!(await proof.retain()) || !proof.renderCurrent())
    )
      throw new Error('Report owner was retired before display.');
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
