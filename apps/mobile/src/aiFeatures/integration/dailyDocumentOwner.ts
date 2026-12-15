import { AnalysisContextBudgetError } from '@orot/agent-runtime';
import { dailyNativeContextWindow } from './dailyReportContextBudget';
import type { AppleGenerationOptions } from '@orot/provider-apple';
import { ownsDailyAppleSelection } from './dailyReportProviderSelection';
import { bindDailyAppleRequest } from '../../providers/apple/dailyRequestBinding';
import { dailyAppleProtection } from '../../providers/apple/nativeBridge';
import type { DailyReportOpenNativeDocumentOwner } from './dailyReportTypes';

/** Only the stock on-device bridge can carry the native protection generation.
 * A foreground return must not revive a suspended tool callback. */
export function dailyDocumentOwner(
  databaseCurrent: (
    day: Parameters<DailyReportOpenNativeDocumentOwner>[0]['day'],
  ) => boolean,
): DailyReportOpenNativeDocumentOwner {
  return ({ selected, runId, day }) => {
    const provider = selected.provider;
    const witness = selected.onDeviceSelectionWitness;
    if (
      !runId ||
      selected.remoteProcessing ||
      !ownsDailyAppleSelection(selected) ||
      !witness
    )
      return;
    const epoch = dailyAppleProtection();
    if (!epoch) return;
    const sourceCurrent = () =>
      witness.isCurrent() &&
      databaseCurrent(day) &&
      dailyAppleProtection() === epoch;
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
        if (signal.aborted || !current())
          throw new Error('Daily operation retired.');
        signal.addEventListener('abort', retire, { once: true });
        try {
          const options = {
            signal: controller.signal,
            analysisContextWindow: dailyNativeContextWindow(selected),
            nativeHandoffFence: async () => {
              if (!current() || !(await reprove()) || !current()) return;
              bindDailyAppleRequest(request, runId, epoch);
              return { current, dispose: () => {} };
            },
          } satisfies AppleGenerationOptions;
          const result = await provider.generate(request, options);
          if (
            !signal.aborted &&
            current() &&
            !result.ok &&
            result.error.code === 'context_limit'
          )
            throw new AnalysisContextBudgetError();
          if (!result.ok || signal.aborted || !current())
            throw new Error('Daily handoff unavailable.');
          return result.value;
        } finally {
          signal.removeEventListener('abort', retire);
        }
      },
    };
  };
}
