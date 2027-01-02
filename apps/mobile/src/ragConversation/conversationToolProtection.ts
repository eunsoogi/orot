import { conversationExecutionNative } from './conversationExecutionNative';
import {
  bindLocalEncounterProtection,
  bindSentRequestProtection,
} from '../encounterReview/localEncounterProtection';
import type { CaptureOverviewDailyReportProtection } from '../conversationTools/overviewDailyReportView';

/** Bind the generation once per tool read; a new generation cannot repair a
 * previously rejected witness. The answer being written may read it on any screen. */
export const captureOverviewDailyReportProtection: CaptureOverviewDailyReportProtection =
  () => {
    const native = bindLocalEncounterProtection(
      conversationExecutionNative(),
      bindSentRequestProtection,
    );
    if (!native) return null;
    return {
      protectedDataAvailable: async () =>
        (await native.protectedDataAvailable()) === true,
    };
  };
