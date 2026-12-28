import type { LanguageModelProvider } from '@orot/model-runtime';
import { bindDailyDocumentHandoff } from '../../providers/dailyDocumentHandoff';
import { providerFailureKind } from '../../ragConversation/outcome';
import { selectedTextModelError } from '../../providers/selection/providerSelection';
import { conversationReceiptSelection } from './conversationReceiptSelection';
import { isOnDeviceAppDataInstance } from '../../agent/execution/appDataModelAllowlist';
import { reportDailyModelDiagnostic } from './dailyReportFailureDiagnostics';
import {
  resolveSelectedAiProvider,
  type SelectedAiResolution,
} from './provider';
import type {
  DailyReportFailureCode,
  DailyReportRunInput,
  DailyReportServiceRequest,
} from './dailyReportTypes';

// Observer wrappers preserve request options but replace the provider object.
// Attest only the exact wrapped selection produced from the trusted local adapter.
const localSelections = new WeakMap<
  object,
  {
    original: LanguageModelProvider;
    provider: LanguageModelProvider;
    open: NonNullable<ReturnType<typeof bindDailyDocumentHandoff>>;
  }
>();
function connectDocumentHandoff(
  original: LanguageModelProvider,
  selected: Extract<SelectedAiResolution, { status: 'ready' }>,
) {
  const { provider } = selected;
  const open = bindDailyDocumentHandoff(original, provider);
  if (open) localSelections.set(selected, { original, provider, open });
}
/** Connect the documents of a paused report to its resumed selection. */
export function resumeDailyDocumentHandoff(
  paused: Extract<SelectedAiResolution, { status: 'ready' }>,
  resumed: Extract<SelectedAiResolution, { status: 'ready' }>,
) {
  const binding = localSelections.get(paused);
  if (binding?.provider === paused.provider)
    connectDocumentHandoff(binding.original, resumed);
}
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
    reportDailyModelDiagnostic('selection', 'started');
    let selected: SelectedAiResolution;
    try {
      const resolved = await (input.resolveSelected
        ? input.resolveSelected(request.signal, current)
        : resolveSelectedAiProvider(undefined, undefined, {
            kind: 'report',
            signal: request.signal,
            isCurrent: current,
          }));
      if (!current()) return { status: 'cancelled' as const };
      selected = conversationReceiptSelection(resolved, request.observer);
      if (
        selected.status === 'ready' &&
        resolved.status === 'ready' &&
        !resolved.remoteProcessing &&
        isOnDeviceAppDataInstance(resolved.provider) &&
        resolved.option.provider === resolved.provider
      )
        connectDocumentHandoff(resolved.provider, selected);
    } catch {
      if (!current()) return { status: 'cancelled' as const };
      reportDailyModelDiagnostic('selection', 'unavailable');
      return {
        status: 'unavailable' as const,
        code: 'provider_unavailable' as const,
      };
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
      const metadata =
        selected.status === 'unavailable'
          ? selected.providerErrorCode
          : undefined;
      reportDailyModelDiagnostic(
        'provider_error',
        metadata === 'authentication_required' ||
          metadata === 'credential_unavailable' ||
          metadata === 'rate_limited' ||
          metadata === 'malformed_response'
          ? metadata
          : (reason ?? 'provider_unavailable'),
      );
      reportDailyModelDiagnostic('selection', 'unavailable');
      const kind = providerFailureKind(metadata);
      const code: DailyReportFailureCode =
        kind === 'provider_authentication' ||
        kind === 'provider_rate_limited' ||
        kind === 'provider_response_malformed'
          ? kind
          : 'provider_unavailable';
      return { status: 'unavailable' as const, code };
    }
    reportDailyModelDiagnostic('selection', 'completed');
    return selected;
  } finally {
    if (stillCurrent() && input.deadlineContext.stage === 'provider_selection')
      input.deadlineContext.stage = 'workflow';
  }
}
