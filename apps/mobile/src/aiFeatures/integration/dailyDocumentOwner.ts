import { traceDailyProtectedStage } from './dailyReportDataDiagnostics';
import { invokeProductionRequest } from '@orot/agent-runtime';
import { dailyNativeContextWindow } from './dailyReportContextBudget';
import { openDailyDocumentHandoff } from './dailyReportProviderSelection';
import type { DailyReportOpenNativeDocumentOwner } from './dailyReportTypes';

/** Only the stock on-device bridge can carry the native protection generation.
 * A foreground return must not revive a suspended tool callback. */
export function dailyDocumentOwner(
  databaseCurrent: (
    day: Parameters<DailyReportOpenNativeDocumentOwner>[0]['day'],
  ) => boolean,
): DailyReportOpenNativeDocumentOwner {
  return ({ selected, runId, day }) => {
    const witness = selected.onDeviceSelectionWitness;
    if (!runId || selected.remoteProcessing || !witness) return;
    const handoff = openDailyDocumentHandoff(selected, runId);
    if (!handoff) return;
    const sourceCurrent = () =>
      witness.isCurrent() && databaseCurrent(day) && handoff.current();
    if (!sourceCurrent()) return;
    const controller = new AbortController();
    const retire = () => controller.abort();
    const unsubscribe = witness.subscribe(retire);
    const current = () => !controller.signal.aborted && sourceCurrent();
    return {
      current,
      sourceCurrent,
      retire() {
        retire();
        unsubscribe();
      },
      async dispatch(request, signal, reprove) {
        if (signal.aborted || !current()) {
          traceDailyProtectedStage('provider', 'authority_lost');
          throw new Error('Daily operation retired.');
        }
        signal.addEventListener('abort', retire, { once: true });
        try {
          const result = await invokeProductionRequest(
            handoff.forRequest(
              current,
              reprove,
              dailyNativeContextWindow(selected),
            ),
            request,
            controller.signal,
          );
          if (signal.aborted || !current())
            throw new Error('Daily handoff unavailable.');
          return result;
        } catch (error) {
          if (signal.aborted || !current()) {
            traceDailyProtectedStage('provider', 'authority_lost');
            throw new Error('Daily handoff unavailable.');
          }
          throw error;
        } finally {
          signal.removeEventListener('abort', retire);
        }
      },
    };
  };
}
