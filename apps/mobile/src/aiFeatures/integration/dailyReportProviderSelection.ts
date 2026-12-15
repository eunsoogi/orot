import { bindDailyDocumentHandoff } from '../../providers/dailyDocumentHandoff';
import { selectedTextModelError } from '../../providers/selection/providerSelection';
import { conversationReceiptSelection } from './conversationReceiptSelection';
import { isOnDeviceAppDataInstance } from '../../agent/execution/appDataModelAllowlist';
import { providerDiagnostic } from '../../providers/diagnostics';
import {
  resolveSelectedAiProvider,
  type SelectedAiResolution,
} from './provider';
import type {
  DailyReportRunInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';

// Observer wrappers preserve request options but replace the provider object.
// Attest only the exact wrapped selection produced from the trusted local adapter.
const localSelections = new WeakMap<
  object,
  {
    provider: object;
    open: NonNullable<ReturnType<typeof bindDailyDocumentHandoff>>;
  }
>();
export function openDailyDocumentHandoff(
  selected: SelectedAiResolution,
  runId: string,
) {
  const binding = localSelections.get(selected);
  if (selected.status === 'ready' && binding?.provider === selected.provider)
    return binding.open(runId);
}

/** Look up only the selected provider. No consent or model work starts here. */
export async function selectDailyReportProvider(
  input: DailyReportRunInput,
  request: DailyReportServiceRequest,
  stillCurrent = () => true,
) {
  const current = () => !request.signal.aborted && stillCurrent();
  if (!current()) return { status: 'cancelled' as const };
  try {
    input.deadlineContext.stage = 'provider_selection';
    providerDiagnostic('daily_report', 'selection', 'started');
    let selected: SelectedAiResolution;
    try {
      const resolved = await (
        input.resolveSelected ?? resolveSelectedAiProvider
      )();
      if (!current()) return { status: 'cancelled' as const };
      selected = conversationReceiptSelection(resolved, request.observer);
      if (
        selected.status === 'ready' &&
        resolved.status === 'ready' &&
        !resolved.remoteProcessing &&
        isOnDeviceAppDataInstance(resolved.provider) &&
        resolved.option.provider === resolved.provider
      ) {
        const open = bindDailyDocumentHandoff(
          resolved.provider,
          selected.provider,
        );
        if (open)
          localSelections.set(selected, { provider: selected.provider, open });
      }
    } catch {
      if (!current()) return { status: 'cancelled' as const };
      providerDiagnostic('daily_report', 'selection', 'unavailable');
      return { status: 'unavailable' as const };
    }
    if (!current()) return { status: 'cancelled' as const };
    // A ready resolver must still offer text through this available option.
    // Do not read a protected snapshot for an unusable selection.
    const reason =
      selected.status === 'ready'
        ? selectedTextModelError(selected, {
            // The original local text route binds the resolved provider and model.
            // A different option disqualifies only the supplemental document tool.
            requireMatchingOption: selected.remoteProcessing,
          })
        : 'provider_unavailable';
    if (selected.status !== 'ready' || reason) {
      providerDiagnostic(
        'daily_report',
        'provider_error',
        reason ?? 'provider_unavailable',
      );
      providerDiagnostic('daily_report', 'selection', 'unavailable');
      return { status: 'unavailable' as const };
    }
    providerDiagnostic('daily_report', 'selection', 'completed');
    return selected;
  } finally {
    if (stillCurrent() && input.deadlineContext.stage === 'provider_selection')
      input.deadlineContext.stage = 'workflow';
  }
}
