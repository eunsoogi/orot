import type { SqlDatabase } from '@orot/storage';
import {
  presentPossibility,
  newestDisplayablePossibility,
} from './firstDisplayablePossibility';
import { selectPossibilityCandidates } from './selectPossibilityCandidates';
import { earlierSavedPossibilityDisplay } from './earlierSavedPossibilityDisplay';
import { selectConversationPossibilityOriginal } from '../storage/readConversationPossibilityOriginal';
import { parsePossibilityConversationReport } from '../ragConversation/conversationReportTemplate';
import { createReadOnlyPeriodValidation } from '../storage/readOnlyPeriodValidation';
import { projectTypedPossibilityReport } from './conversationReportEvidence';
import {
  holdOverviewPossibilityDisplayOwner,
  holdSelectedPossibilityAdmission,
  type SelectedPossibilityAdmission,
} from './selectedPossibilityAdmission';

import { admittedOverviewPossibilityPhotos } from './admittedOverviewPossibilityPhotos';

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
    const { found, exists } = await newestDisplayablePossibility(
      tx,
      database,
      undefined,
      () => true,
    );
    // Saved reports none of which can be shown are a failure, not none.
    if (!found && exists) throw new Error('No saved report can be shown.');
    owner = found?.lease ?? null;
  });
  return owner;
}

export async function readLatestOwnedPossibility(
  database: SqlDatabase,
  lease: Lease | undefined,
  signal: AbortSignal,
  admission: SelectedPossibilityAdmission,
  live?: OverviewPossibilityOriginalStamp,
  observeExactOriginal?: (
    raw: string,
    stamp: OverviewPossibilityOriginalStamp,
  ) => void,
  presentation: 'strict' | 'overview' = 'strict',
  newestOverview?: {
    readonly observeShown?: (
      owner: Lease,
      stamp: OverviewPossibilityOriginalStamp,
    ) => void;
  },
) {
  const continuity = admission.overviewContinuity;
  // At a Glance reads one committed transaction under its display owner.
  // Strict callers keep the two-pass comparison. One that repeats it before
  // every use needs no epoch proof, which would end at a write of other rows.
  const display = presentation === 'overview' && continuity !== undefined;
  // The global Overview winner needs its own retained display owner.
  const shouldFindNewest = newestOverview && display;
  // A deleted active session supplies no lease. Only the existing global
  // display read can select a remaining original, never a stamped action.
  if (!lease && (!shouldFindNewest || live))
    throw new Error('Report session owner is unavailable.');
  const proof =
    continuity && (display || admission.comparesOnEveryUse)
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
      owner: Lease | undefined;
    } = { value: null, located: false, owner: lease };
    await database.transaction(async tx => {
      if (!proof.current()) return;
      // The newest readable report of this conversation other than `live`.
      let fallback: typeof result.value = null;
      if (presentation === 'overview' && (!live || shouldFindNewest)) {
        // The newest report the display read accepts, else none.
        const { found, exists } = await newestDisplayablePossibility(
          tx,
          database,
          shouldFindNewest ? undefined : lease,
          proof.current,
        );
        if (!proof.current()) return;
        if (exists) {
          // Saved reports none of which can be shown are a failure, not none.
          result.located = true;
          if (
            found &&
            lease &&
            found.lease.id === lease.id &&
            found.lease.version !== lease.version
          )
            throw new Error('Report session version changed.');
          // A predecessor may win globally. For the active conversation,
          // never replace a readable stamped original with a different
          // same-session row.
          if (
            !found ||
            !live ||
            found.lease.id !== lease?.id ||
            (found.value.original.id === live.artifactId &&
              found.value.original.createdAt === live.createdAt)
          ) {
            result.owner = found?.lease ?? lease;
            result.value = found?.value ?? null;
            return;
          }
          fallback = found.value;
        }
      }
      const row = live
        ? { id: live.artifactId, created_at: live.createdAt }
        : presentation === 'overview'
          ? undefined
          : (await selectPossibilityCandidates(tx, lease, presentation))[0];
      if (!proof.current()) return;
      if (!row) {
        if (!lease) return; // The global search positively found no remaining candidate.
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
      if (!lease) throw new Error('Report session owner is unavailable.');
      result.value = await selectConversationPossibilityOriginal(
        tx,
        database,
        { artifactId: row.id, createdAt: row.created_at, lease },
        proof.current,
        createReadOnlyPeriodValidation(tx),
        presentation,
      );
      result.value ??= fallback;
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
    if (
      !last.owner ||
      !last.value ||
      !first.value ||
      first.value.raw !== last.value.raw
    )
      throw new Error('The exact stored report could not be confirmed.');
    const report =
      last.value.result?.sections.length === 5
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
    const sameSession = last.owner.id === lease?.id;
    if (sameSession) observeExactOriginal?.(last.value.raw, stamp);
    if (shouldFindNewest) newestOverview?.observeShown?.(last.owner, stamp);
    if (
      admission.overviewContinuity &&
      (!(await proof.retain()) || !proof.renderCurrent())
    )
      throw new Error('Report owner was retired before display.');
    keep = true;
    const { original } = last.value;
    const projected = presentPossibility(
      database,
      last.owner,
      original,
      report,
      proof.renderCurrent,
      display && sameSession ? last.value.generation : undefined,
      last.value.newDocumentAvailable,
      display && sameSession && last.value.result
        ? admittedOverviewPossibilityPhotos(
            database,
            last.owner,
            last.value,
            proof,
          )
        : undefined,
    );
    return sameSession ? projected : earlierSavedPossibilityDisplay(projected);
  } finally {
    if (!keep) proof.dispose();
  }
}
