import type { LanguageModelProvider } from '@orot/model-runtime';
import { openDailyDocumentHandoff } from './dailyReportProviderSelection';
import type {
  DailyReportNativeDocumentOwner,
  DailyReportOpenNativeDocumentOwner,
} from './dailyReportTypes';

const workflowProviders = new WeakMap<
  DailyReportNativeDocumentOwner,
  () => LanguageModelProvider | undefined
>();

/** A matching provider ID or caller-supplied owner cannot open this transport. */
export function dailyDocumentWorkflowProvider(
  owner: DailyReportNativeDocumentOwner,
) {
  return workflowProviders.get(owner)?.();
}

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
    const controller = new AbortController();
    const current = () =>
      !controller.signal.aborted &&
      witness.isCurrent() &&
      databaseCurrent(day) &&
      handoff.current();
    if (!current()) return;
    const retire = () => controller.abort();
    const unsubscribe = witness.subscribe(retire);
    let workflowOpened = false;
    const owner: DailyReportNativeDocumentOwner = {
      current,
      retire() {
        retire();
        unsubscribe();
      },
    };
    workflowProviders.set(owner, () => {
      if (workflowOpened || !current()) return;
      workflowOpened = true;
      return handoff.forWorkflow(current, controller);
    });
    return owner;
  };
}
