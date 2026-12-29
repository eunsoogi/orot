import { sameDailyReportSettings } from '../../agent/execution/dailyReportSavedConsent';
import {
  dailyReportWarmConsentChanged,
  type DailyReportWarmSettingsOwner,
} from '../../agent/execution/dailyReportWarmSettingsOwner';
import type { DailyReportSnapshotResult } from '../../healthEvidence/healthContext/dailyReportSnapshotResult';
import type { createDailyReportSnapshotRefresh } from './dailyReportSnapshotRefresh';
import type { DailyReportSupplement } from './dailyReportSupplement';
import type {
  DailyReportFailureCode,
  DailyReportServiceRequest,
} from './dailyReportTypes';
import type { SelectedAiResolution } from './provider';

export type DailyReportResumeSettings = {
  paused?: DailyReportWarmSettingsOwner;
  /** The second read, made when Continue is pressed. */
  renewed?: DailyReportWarmSettingsOwner | null;
};
type Sources =
  | { status: 'current'; snapshot: DailyReportSnapshotResult }
  | { status: 'refused'; code: DailyReportFailureCode };

/** Checks what a paused report used and names why its resume is refused. The
 * order is fixed: model or account, consent, day, sources, a failed read, then
 * an inactive app or a lock. `error` shows the general text of a conversation. */
export function dailyReportResumeProof(input: {
  readonly request: DailyReportServiceRequest;
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  readonly initial: DailyReportSnapshotResult;
  readonly inspect: () => ReturnType<
    ReturnType<typeof createDailyReportSnapshotRefresh>['inspect']
  >;
  readonly supplement?: DailyReportSupplement;
  readonly settings: DailyReportResumeSettings;
  readonly dayCurrent: () => boolean;
  readonly active: () => boolean;
  readonly unlocked: () => Promise<boolean>;
}) {
  const { settings, supplement, active, unlocked } = input;
  const { signal } = input.request;
  const refused = (code: DailyReportFailureCode): Sources => ({
    status: 'refused',
    code,
  });

  // The photo proof holds only while the app is active, so its answer in another
  // phase says nothing about a photo. A photo that was left out has a notice.
  const usesPhotos = supplement?.records.some(
    record => record.source !== 'meal',
  );
  const provable = () => active() || !usesPhotos;

  /** A proven change comes before a failed read. After the claim, `claimed` is
   * the state it was made for, and any later record write refuses the resume. */
  async function sources(
    claimed?: DailyReportSnapshotResult,
  ): Promise<Sources> {
    const read = await Promise.resolve()
      .then(input.inspect)
      .catch(() => undefined);
    const now = read && 'snapshot' in read ? read.snapshot : undefined;
    const generation = now?.sourceSnapshot;
    if (
      read?.status === 'mismatch' ||
      (generation &&
        (generation.deletionGeneration !==
          input.initial.sourceSnapshot.deletionGeneration ||
          (claimed &&
            generation.mutationGeneration !==
              claimed.sourceSnapshot.mutationGeneration)))
    )
      return refused('source_revision_changed');
    let failed = !now;
    if (supplement && provable()) {
      const held = await supplement
        .reprove()
        .then(proven => proven && supplement.current())
        .catch(() => undefined);
      if (held === undefined) failed = true;
      else if (!held) {
        if (!provable() || !(await unlocked())) return refused('error');
        return refused('source_revision_changed');
      }
    }
    if (now && !failed) return { status: 'current', snapshot: now };
    return refused((await unlocked()) ? 'source_read_failed' : 'error');
  }

  // A report that used a photo or a meal also needs those rows of the grant.
  // Its own request would be refused without them, but the opening reply would
  // not. Rows that it does not need, such as another feature's, are no reason.
  const uses = {
    meals: supplement?.includesMeals === true,
    photos:
      supplement?.records.some(
        record => record.source === 'conversation_image',
      ) === true,
  };
  const settingsLost = () => {
    const { paused, renewed } = settings;
    if (!paused) return false;
    if (!paused.isCurrent()) return true;
    if (renewed === undefined) return false;
    return (
      !sameDailyReportSettings(paused, renewed, uses) || !renewed?.isCurrent()
    );
  };
  // The overseas transfer row is part of the consent. Nothing is sent while it is
  // unselected, so the resume ends here and not after a read of the records.
  const settingsChanged = () =>
    settingsLost() || settings.renewed?.overseasRowSelected === false;
  const settingsReason = async () => {
    // Everything else still holds, so only the row is missing.
    if (!settingsLost()) return 'overseas_transfer_unselected' as const;
    return (await dailyReportWarmConsentChanged(
      input.selected,
      settings.paused!,
      uses,
    ))
      ? ('consent_required' as const)
      : ('error' as const);
  };

  async function firstReason(
    known?: Sources,
    claimed?: DailyReportSnapshotResult,
  ): Promise<DailyReportFailureCode> {
    if (settingsChanged()) return settingsReason();
    if (!input.dayCurrent()) return 'day_changed';
    // Without a second settings read nothing was pressed, or the device is
    // locked. Protected records are not read only to choose a text then.
    if (!known && (!settings.renewed || !(await unlocked()))) return 'error';
    const found = known ?? (await sources(claimed));
    // Settings can change during the read, and they come first.
    if (settingsChanged()) return settingsReason();
    if (!input.dayCurrent()) return 'day_changed';
    return found.status === 'refused' ? found.code : 'error';
  }

  return {
    sources,
    settingsChanged,
    /** Only an ended request reads as a stop. A reason that cannot be read
     * falls back to the general text. */
    async reason(...known: Parameters<typeof firstReason>) {
      if (signal.aborted) return 'cancelled' as const;
      const code = await firstReason(...known).catch(() => 'error' as const);
      return signal.aborted ? ('cancelled' as const) : code;
    },
  };
}
