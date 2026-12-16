import type { LanguageModelRequest } from '@orot/model-runtime';
import type { DailyReportOpenNativeDocumentOwner } from './dailyReportTypes';
import { traceDailyProtectedStage } from './dailyReportDataDiagnostics';
import { stableJson } from './evidenceUtils';

type NativeDispatch = NonNullable<
  ReturnType<DailyReportOpenNativeDocumentOwner>
>['dispatch'];
/** Every request, including the fresh quote stage, must prove the exact
 * immutable offer and the current native document owner just before dispatch. */
export function dailyScopedReadDispatch(
  owns: (signal: AbortSignal) => boolean,
  admit: (offer: LanguageModelRequest) => void,
  dispatch: NativeDispatch,
) {
  return async (
    request: LanguageModelRequest,
    signal: AbortSignal,
    reprove: () => Promise<boolean>,
  ) => {
    if (!owns(signal)) return;
    admit(request);
    const stamp = stableJson(request);
    const current = () => owns(signal) && stableJson(request) === stamp;
    let sampled = false;
    let admitted = false;
    traceDailyProtectedStage('provider', 'started');
    try {
      const response = await dispatch(request, signal, async () => {
        traceDailyProtectedStage('fence', 'started');
        try {
          if (sampled || !current()) {
            traceDailyProtectedStage('fence', 'unavailable');
            return false;
          }
          sampled = true;
          admitted = !!(await reprove()) && current();
          traceDailyProtectedStage(
            'fence',
            admitted ? 'completed' : 'unavailable',
          );
          return admitted;
        } catch (error) {
          traceDailyProtectedStage('fence', 'failed');
          throw error;
        }
      });
      traceDailyProtectedStage('provider', 'completed');
      return admitted && current() ? response : undefined;
    } catch (error) {
      traceDailyProtectedStage('provider', 'failed', error);
      throw error;
    }
  };
}
