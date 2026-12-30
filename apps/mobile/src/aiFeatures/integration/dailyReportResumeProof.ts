import { sameDailyReportSettings } from '../../agent/execution/dailyReportSavedConsent';
import {
  dailyReportWarmConsentChanged,
  type DailyReportWarmSettingsOwner,
} from '../../agent/execution/dailyReportWarmSettingsOwner';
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

/** Names why the resume of a paused report is refused. The order is fixed: model
 * or account, consent, day, then an inactive app or a lock. `error` shows the
 * general text of a conversation. Its records may have changed meanwhile: the
 * report goes on from what it read before the pause. */
export function dailyReportResumeProof(input: {
  readonly request: DailyReportServiceRequest;
  readonly selected: Extract<SelectedAiResolution, { status: 'ready' }>;
  readonly supplement?: DailyReportSupplement;
  readonly settings: DailyReportResumeSettings;
  readonly dayCurrent: () => boolean;
}) {
  const { settings, supplement } = input;
  const { signal } = input.request;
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
  // unselected, so the resume ends here.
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

  async function firstReason(): Promise<DailyReportFailureCode> {
    if (settingsChanged()) return settingsReason();
    return input.dayCurrent() ? 'error' : 'day_changed';
  }

  return {
    settingsChanged,
    /** Only an ended request reads as a stop. A reason that cannot be read
     * falls back to the general text. */
    async reason() {
      if (signal.aborted) return 'cancelled' as const;
      const code = await firstReason().catch(() => 'error' as const);
      return signal.aborted ? ('cancelled' as const) : code;
    },
  };
}
