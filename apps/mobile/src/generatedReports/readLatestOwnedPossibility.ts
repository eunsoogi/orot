import { savedPossibilityText } from './firstDisplayablePossibility';
import type { SqlDatabase, SqlExecutor } from '@orot/storage';
import {
  firstDisplayablePossibility,
  overviewPossibilityCandidateLimit,
} from './firstDisplayablePossibility';
import {
  conversationCatalogArtifactPredicate,
  conversationCatalogExclusions,
} from './conversationCatalogExclusions';
import { selectConversationPossibilityOriginal } from '../storage/readConversationPossibilityOriginal';
import { parsePossibilityConversationReport } from '../ragConversation/conversationReportTemplate';
import { createReadOnlyPeriodValidation } from '../storage/readOnlyPeriodValidation';
import {
  projectConversationPossibility,
  projectTypedPossibilityReport,
} from './conversationReportEvidence';
import {
  holdOverviewPossibilityDisplayOwner,
  holdSelectedPossibilityAdmission,
  type SelectedPossibilityAdmission,
} from './selectedPossibilityAdmission';

export type OverviewPossibilityOriginalStamp = Readonly<{
  artifactId: string;
  createdAt: string;
}>;
type Lease = Readonly<{ id: string; version: number }>;

/** Only consider persisted typed completions from the exact attached session,
 * or, for At a Glance's latest lookup, from any visible session of the current
 * generation. Archive prose and catalog labels are not authority. */
const typedCandidates = (
  all: boolean,
) => `SELECT a.id, a.created_at, s.id AS session_id, s.version
  FROM conversation_artifacts a
  JOIN conversation_artifact_sessions s ON s.id=a.session_id${all ? '' : ' AND s.version=?'} AND s.hidden=0
  JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
  WHERE ${all ? 'NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)' : 'a.session_id=?'} AND
    CASE WHEN json_valid(a.result_json)
      THEN json_type(a.result_json, '$.possibilityOriginal') IS NOT NULL
        OR (? = 'overview' AND json_type(a.result_json, '$.possibilityOverviewOriginal') IS NOT NULL)
      ELSE 0 END`;

/** Order both formats in SQLite so IDs use the same collation on a timestamp
 * tie. Only the selected identity passes to the existing protected proof. */
async function selectPossibilityCandidates(
  tx: SqlExecutor,
  lease: Lease | undefined,
  presentation: 'strict' | 'overview',
  limit = 1,
) {
  const typedArgs = lease
    ? [lease.version, lease.id, presentation]
    : [presentation];
  if (presentation === 'strict')
    return (
      await tx.execute(
        `${typedCandidates(!lease)} ORDER BY a.created_at DESC, a.id DESC LIMIT ${limit}`,
        typedArgs,
      )
    ).rows;
  const excludedTable = await tx.execute(
    "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = ?",
    [conversationCatalogExclusions],
  );
  const visible = excludedTable.rows.length
    ? `AND NOT EXISTS (SELECT 1 FROM ${conversationCatalogExclusions} e WHERE e.artifact_id=a.id)`
    : '';
  const { rows } = await tx.execute(
    `SELECT id, created_at, session_id, version FROM (
     ${typedCandidates(!lease)}
     UNION ALL
     SELECT a.id, a.created_at, s.id, s.version FROM conversation_artifacts a
     JOIN conversation_completions c ON c.message_id=a.id AND c.request_id=a.id AND c.session_id=a.session_id
     JOIN conversation_requests r ON r.id=c.request_id AND r.session_id=a.session_id AND r.created_at=a.created_at
     JOIN conversation_artifact_sessions s ON s.id=a.session_id AND s.version=r.session_version
     JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
     WHERE ${lease ? 's.id=? AND s.version=? AND ' : ''}s.hidden=0
       AND r.status='completed' AND r.input_json IS NULL AND r.interruption_reason IS NULL
       AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_deleted_artifacts x WHERE x.id=a.id)
       AND NOT EXISTS (SELECT 1 FROM conversation_invalid_parents x WHERE x.id=a.id)
       AND CASE WHEN json_valid(a.result_json) THEN
         (${conversationCatalogArtifactPredicate})
         AND json_type(a.result_json, '$.possibilityOriginal') IS NULL
         AND json_type(a.result_json, '$.possibilityOverviewOriginal') IS NULL
       ELSE 0 END ${visible}
     )
     ORDER BY created_at DESC, id DESC LIMIT ${limit}`,
    [...typedArgs, ...(lease ? [lease.id, lease.version] : [])],
  );
  return rows;
}

/** At a Glance shows the latest saved possibility whichever model's
 * conversation saved it (#3150). Locate only the owning session of the newest
 * report the session-scoped display read accepts; that read then shows it. */
export async function locateLatestOverviewPossibilitySession(
  database: SqlDatabase,
): Promise<Lease | null> {
  let owner: Lease | null = null;
  await database.transaction(async tx => {
    const candidates = await selectPossibilityCandidates(
      tx,
      undefined,
      'overview',
      overviewPossibilityCandidateLimit,
    );
    const found = await firstDisplayablePossibility(
      tx,
      database,
      candidates,
      () => true,
    );
    // Saved reports none of which can be shown are a failure, not none.
    if (!found && candidates.length)
      throw new Error('No saved report can be shown.');
    owner = found?.lease ?? null;
  });
  return owner;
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
  const continuity = admission.overviewContinuity;
  // At a Glance reads one committed transaction under its display owner.
  // Strict callers keep the epoch proof and the two-pass comparison.
  const display = presentation === 'overview' && continuity !== undefined;
  const proof = display
    ? holdOverviewPossibilityDisplayOwner(database, signal, {
        ...admission,
        overviewContinuity: continuity,
      })
    : holdSelectedPossibilityAdmission(database, signal, admission);
  if (!proof) throw new Error('Report owner is unavailable.');
  const selected = async () => {
    const result: {
      value: Awaited<ReturnType<typeof selectConversationPossibilityOriginal>>;
      located: boolean;
    } = { value: null, located: false };
    await database.transaction(async tx => {
      if (!proof.current()) return;
      if (!live && presentation === 'overview') {
        // The newest report the display read accepts, else none.
        const candidates = await selectPossibilityCandidates(
          tx,
          lease,
          presentation,
          overviewPossibilityCandidateLimit,
        );
        const found = await firstDisplayablePossibility(
          tx,
          database,
          candidates,
          proof.current,
        );
        if (!proof.current()) return;
        if (found || candidates.length) {
          // Saved reports none of which can be shown are a failure, not none.
          result.located = true;
          result.value = found?.value ?? null;
          return;
        }
      }
      const row = live
        ? { id: live.artifactId, created_at: live.createdAt }
        : presentation === 'overview'
          ? undefined
          : (await selectPossibilityCandidates(tx, lease, presentation))[0];
      if (!proof.current()) return;
      if (!row) {
        // Absence is meaningful only while the exact session lease is readable.
        const owner = await tx.execute(
          `SELECT s.id FROM conversation_artifact_sessions s
           JOIN conversation_artifact_generation g ON g.singleton=1 AND s.generation=g.generation
           WHERE s.id=? AND s.version=? AND s.hidden=0
           AND NOT EXISTS (SELECT 1 FROM conversation_artifact_removed_sessions x WHERE x.id=s.id)`,
          [lease.id, lease.version],
        );
        if (!owner.rows.length) throw new Error('Report owner is unavailable.');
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
    if (!display && !(await proof.confirm()))
      throw new Error('Report owner was retired.');
    const last = display ? first : await selected();
    if (!proof.renderCurrent()) throw new Error('Report owner was retired.');
    if (!first.located && !last.located) return null;
    if (!last.value || !first.value || first.value.raw !== last.value.raw)
      throw new Error('The exact stored report could not be confirmed.');
    const report = last.value.result
      ? projectTypedPossibilityReport(last.value.result)
      : parsePossibilityConversationReport(last.value.original.answer);
    if (!report && !display)
      // At a Glance shows an older answer as saved text
      throw new Error('The stored answer has no supported report structure.');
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
    const { original } = last.value;
    return report
      ? projectConversationPossibility(
          original,
          lease.version,
          report,
          proof.renderCurrent,
        )
      : savedPossibilityText(original, lease.version, proof.renderCurrent);
  } finally {
    if (!keep) proof.dispose();
  }
}
