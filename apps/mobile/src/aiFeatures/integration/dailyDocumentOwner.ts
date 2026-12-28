import type { LanguageModelProvider } from '@orot/model-runtime';
import { openDailyDocumentHandoff } from './dailyReportProviderSelection';
import type {
  DailyReportNativeDocumentOwner,
  DailyReportOpenNativeDocumentOwner,
} from './dailyReportTypes';

type ProveAtHandoff = (signal: AbortSignal) => Promise<boolean>;
const workflowProviders = new WeakMap<
  DailyReportNativeDocumentOwner,
  (reprove: ProveAtHandoff) => LanguageModelProvider | undefined
>();

/** A matching provider ID or caller-supplied owner cannot open this transport. */
export function dailyDocumentWorkflowProvider(
  owner: DailyReportNativeDocumentOwner,
  reprove: ProveAtHandoff,
) {
  return workflowProviders.get(owner)?.(reprove);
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
    const sourceCurrent = () =>
      witness.isCurrent() && databaseCurrent(day) && handoff.current();
    if (!sourceCurrent()) return;
    const controller = new AbortController();
    const retire = () => controller.abort();
    const unsubscribe = witness.subscribe(retire);
    const current = () => !controller.signal.aborted && sourceCurrent();
    let workflowOpened = false;
    const owner: DailyReportNativeDocumentOwner = {
      current,
      sourceCurrent,
      retire() {
        retire();
        unsubscribe();
      },
    };
    workflowProviders.set(owner, reprove => {
      if (workflowOpened || !current()) return;
      workflowOpened = true;
      return handoff.forWorkflow(current, reprove, controller);
    });
    return owner;
  };
}
