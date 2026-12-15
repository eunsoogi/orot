import { conversationExecutionNative } from './conversationExecutionNative';
import { bindLocalEncounterProtection } from '../encounterReview/localEncounterProtection';
import type { CaptureOverviewDailyReportProtection } from '../conversationTools/overviewDailyReportView';

/** Bind the generation once per tool read; neither a new generation nor a
 * returned foreground phase can repair a previously rejected witness. */
export const captureOverviewDailyReportProtection: CaptureOverviewDailyReportProtection =
  () => {
    const native = bindLocalEncounterProtection(conversationExecutionNative());
    if (!native) return null;
    return {
      isActive: () => native.currentPhase?.() === 'active',
      protectedDataAvailable: async () =>
        (await native.protectedDataAvailable()) === true,
    };
  };
