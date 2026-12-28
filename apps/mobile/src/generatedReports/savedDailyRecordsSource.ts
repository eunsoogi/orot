import type { SqlDatabase } from '@orot/storage';
import type { EvidenceSourceReadResult } from '../aiFeatures/integration/evidenceSourceDocument';
import { LocalEvidenceReferenceRegistry } from '../aiFeatures/integration/evidenceRegistry';
import { createDailyReportSourceRouting } from '../aiFeatures/integration/dailyReportSources';
import { createDailyReportStorage } from '../storage/dailyReportStorage';
import { currentCanonicalEvidenceOwner } from '../storage/canonicalEvidenceOwner';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import {
  bindDailySourceProtection,
  dailySourceProtection,
} from './catalogRowOwner';
import type { EvidenceReference } from '@orot/agent-runtime';
import type {
  GeneratedReportCitationSelection,
  SavedDailySource,
  SavedDailySourceTarget,
} from './types';

const unavailable = { status: 'unavailable' } as const;
type Resolve = NonNullable<SavedDailySource['resolve']>;

/** The Records-owned reader borrows only the canonical saved-source lookup.
 * It cannot run a model, refresh a report, or adopt a replacement database. */
export function createSavedDailyRecordsSource(
  database: SqlDatabase,
  dependencies: {
    data: typeof import('../aiFeatures/integration/localData').openAiFeatureLocalData;
  },
  owns: (database: SqlDatabase) => boolean,
) {
  const current = () =>
    owns(database) && currentCanonicalEvidenceOwner() === database;
  const storage = createDailyReportStorage(database);
  const lookup = async (
    identity: SavedDailySourceTarget['savedDailyReport']['identity'],
    signal?: AbortSignal,
  ) => {
    if (!current() || signal?.aborted) return { status: 'error' as const };
    const result = await storage.lookup(identity, signal, 'saved-source');
    if (!current() || signal?.aborted) return { status: 'error' as const };
    return result.status === 'saved'
      ? { ...result, presentationOwner: current }
      : result;
  };
  // One registry owns the resolution and the original read, including the
  // common supplemental source dispatch. No archive alias is minted.
  const routing = createDailyReportSourceRouting({
    registry: new LocalEvidenceReferenceRegistry(),
    report: { lookup },
    data: async () => {
      if (!current()) throw new Error('Daily source owner retired.');
      const data = await dependencies.data();
      if (!current() || data.isCurrentDatabase?.() !== true)
        throw new Error('Daily source data owner retired.');
      return data;
    },
  });
  const selections = new WeakMap<
    EvidenceReference,
    {
      identityKey: string;
      runId: string;
      revision: number;
      ordinal: number;
      confirm: NonNullable<ReturnType<typeof bindLocalProtectedDataGeneration>>;
    }
  >();
  const resolve: Resolve = async (identity, runId, revision, signal, mode) => {
    if (!mode) return unavailable;
    const confirm = bindLocalProtectedDataGeneration();
    const admitted = () => current() && !signal.aborted;
    if (!confirm || !(await confirm(admitted))) return unavailable;
    const result = await routing.dailyReportSources(
      identity,
      runId,
      revision,
      signal,
      mode,
    );
    if (!(await confirm(admitted))) return unavailable;
    if (mode === 'saved-source' && result.status === 'current') {
      result.sources.forEach((reference, ordinal) =>
        selections.set(reference, {
          identityKey: identity.key,
          runId,
          revision,
          ordinal,
          confirm,
        }),
      );
    }
    return result;
  };
  function claim(reference: EvidenceReference, target: SavedDailySourceTarget) {
    const proof = selections.get(reference);
    if (
      !current() ||
      !proof ||
      target.savedDailyReport.identity.key !== proof.identityKey ||
      target.savedDailyReport.runId !== proof.runId ||
      target.savedDailyReport.revision !== proof.revision
    )
      return;
    selections.delete(reference);
    // The existing link control hands back the selected reference itself.
    // Recover its exact original ordinal without changing callers that use
    // their second callback argument for a different source owner's receipt.
    const selection = { target, ordinal: proof.ordinal };
    bindDailySourceProtection(selection, proof.confirm);
    return selection;
  }
  async function open(
    selection: GeneratedReportCitationSelection,
    signal: AbortSignal,
    selected: () => boolean,
  ) {
    const { target, ordinal } = selection;
    if (!('savedDailyReport' in target)) return;
    const admitted = () => !signal.aborted && selected() && current();
    if (!Number.isSafeInteger(ordinal) || ordinal < 0 || !admitted()) return;
    const { identity, runId, revision } = target.savedDailyReport;
    if (target.turnId !== runId) return;
    const confirm = dailySourceProtection(selection);
    if (!confirm || !(await confirm(admitted))) return;
    const resolved = await routing.dailyReportSources(
      identity,
      runId,
      revision,
      signal,
      'saved-source',
    );
    if (resolved.status !== 'current' || !(await confirm(admitted))) return;
    const reference = resolved.sources[ordinal];
    if (!reference) return;
    const exact = async (reading: AbortSignal) => {
      const allowed = () => admitted() && !reading.aborted;
      if (!(await confirm(allowed))) return false;
      const saved = await lookup(identity, reading);
      return (
        saved.status === 'saved' &&
        saved.runId === runId &&
        saved.revision === revision &&
        (await confirm(allowed))
      );
    };
    return {
      reference,
      ownerCurrent: admitted,
      async read(reading: AbortSignal): Promise<EvidenceSourceReadResult> {
        if (!(await exact(reading))) return unavailable;
        const document = await routing.readSource(reference, reading);
        return (await exact(reading)) ? document : unavailable;
      },
    };
  }
  return { current, resolve, claim, open };
}
