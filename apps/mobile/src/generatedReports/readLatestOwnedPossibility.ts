import { savedPossibilityText } from './firstDisplayablePossibility';
import type { SqlDatabase } from '@orot/storage';
import {
  firstDisplayablePossibility,
  overviewPossibilityCandidateLimit,
} from './firstDisplayablePossibility';
import { selectPossibilityCandidates } from './selectPossibilityCandidates';
import { earlierSavedPossibilityDisplay } from './earlierSavedPossibilityDisplay';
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
  newestUnstamped?: {
    readonly observeShown?: (
      owner: Lease,
      stamp: OverviewPossibilityOriginalStamp,
    ) => void;
  },
) {
  const continuity = admission.overviewContinuity;
  // At a Glance reads one committed transaction under its display owner.
  // Strict callers keep the epoch proof and the two-pass comparison.
  const display = presentation === 'overview' && continuity !== undefined;
  // A global candidate is eligible only for an unstamped display with its own
  // retained owner. Exact stamp and strict/tool calls retain their old selection.
  const shouldFindNewest = newestUnstamped && display && !live;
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
      owner: Lease;
    } = { value: null, located: false, owner: lease };
    await database.transaction(async tx => {
      if (!proof.current()) return;
      if (!live && presentation === 'overview') {
        // The newest report the display read accepts, else none.
        const candidates = await selectPossibilityCandidates(
          tx,
          shouldFindNewest ? undefined : lease,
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
          // A same-session report cannot replace the caller's exact lease version.
          if (
            found?.lease.id === lease.id &&
            found.lease.version !== lease.version
          )
            throw new Error('Report session version changed.');
          result.owner = found?.lease ?? lease;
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
    const stamp = {
      artifactId: last.value.original.id,
      createdAt: last.value.original.createdAt,
    };
    if (last.owner.id === lease.id)
      observeExactOriginal?.(last.value.raw, stamp);
    if (shouldFindNewest) newestUnstamped?.observeShown?.(last.owner, stamp);
    if (
      admission.overviewContinuity &&
      (!(await proof.retain()) || !proof.renderCurrent())
    )
      throw new Error('Report owner was retired before display.');
    keep = true;
    const { original } = last.value;
    const projected = report
      ? projectConversationPossibility(
          original,
          last.owner.version,
          report,
          proof.renderCurrent,
        )
      : savedPossibilityText(original, last.owner.version, proof.renderCurrent);
    return last.owner.id !== lease.id
      ? earlierSavedPossibilityDisplay(projected)
      : projected;
  } finally {
    if (!keep) proof.dispose();
  }
}
