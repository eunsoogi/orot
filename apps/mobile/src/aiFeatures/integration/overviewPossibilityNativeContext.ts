import { observeUntilAbort } from '@orot/agent-runtime';
import { isOnDeviceAnalysisSelection } from '../../agent/execution/appDataModelAllowlist';
import type { Stage } from '../../providers/diagnosticTypes';
import { readProviderDiagnosticsBridge } from '../../providers/diagnostics';
import type { RagConversationObserver } from '../../ragConversation/service';
import type { ConversationEntryContext } from './conversationIntent';
import { createLinkedAbortController } from './linkedAbortController';
import { ownsOverviewPossibilityPreflight } from './overviewConsultedPossibilityOwner';
import { AiProviderSelectionError, type requireSelectedAi } from './provider';

type Selection = ReturnType<typeof requireSelectedAi>;
type Route = Readonly<{
  entry?: ConversationEntryContext;
  signal?: AbortSignal;
}>;
const cancelled = () =>
  Object.assign(new Error('Report owner retired.'), { name: 'AbortError' });

function reportReadiness(outcome: 'started' | 'completed') {
  const stage = 'overview_apple_context_readiness' satisfies Stage;
  try {
    readProviderDiagnosticsBridge()?.report('rag', stage, outcome);
  } catch {
    // Opt-in diagnostics cannot affect model readiness or the protected owner.
  }
}

/** A zero window from an available SDK is a readiness gap, not a smaller
 * measured capacity. Retry only the same owned local selection before any
 * model work. Do not fabricate a size, change model, or retry a model result. */
export async function refreshOwnedOverviewNativeContext(
  selected: Selection,
  route: Route | undefined,
  observer: RagConversationObserver | undefined,
  resolve: () => Promise<Selection>,
) {
  if (!selected.option.nativeContextProbePending) return selected;
  // Without the owned wait below, a request must not continue without a size.
  if (
    !isOnDeviceAnalysisSelection(selected) ||
    !route?.signal ||
    !ownsOverviewPossibilityPreflight(route.entry, route.signal, observer)
  )
    throw new AiProviderSelectionError('apple-model-not-ready');
  const witness = selected.onDeviceSelectionWitness;
  const live = () =>
    ownsOverviewPossibilityPreflight(route.entry, route.signal, observer) &&
    witness?.isCurrent() === true;
  if (!live()) throw cancelled();
  reportReadiness('started');

  const { controller, dispose } = createLinkedAbortController(route.signal);
  let unlisten: (() => void) | undefined;
  const started = Date.now();
  const deadline = setTimeout(() => controller.abort(), 1000);
  let pause: ReturnType<typeof setTimeout> | undefined;
  try {
    unlisten = witness?.subscribe(() => controller.abort());
    for (const offset of [120, 880]) {
      if (controller.signal.aborted || Date.now() - started >= 1000) break;
      const delay = Math.max(0, offset - (Date.now() - started));
      const waited = await observeUntilAbort(
        new Promise<void>(done => {
          pause = setTimeout(done, delay);
        }),
        controller.signal,
      );
      if (!live()) throw cancelled();
      if (waited.kind !== 'value') break;
      const result = await observeUntilAbort(resolve(), controller.signal);
      if (!live()) throw cancelled();
      if (result.kind === 'cancelled' || Date.now() - started >= 1000) break;
      if (result.kind !== 'value') continue;
      const next = result.value;
      if (
        next.provider !== selected.provider ||
        next.modelId !== selected.modelId ||
        next.selection.providerId !== selected.selection.providerId ||
        next.selection.modelId !== selected.selection.modelId ||
        next.option.provider !== selected.option.provider ||
        next.recipient !== selected.recipient ||
        !isOnDeviceAnalysisSelection(next) ||
        next.onDeviceSelectionWitness?.isCurrent() !== true
      )
        throw cancelled();
      const measured = next.option.contextWindowTokens;
      if (
        next.option.nativeContextAdmission &&
        !next.option.nativeContextProbePending &&
        typeof measured === 'number' &&
        Number.isSafeInteger(measured) &&
        measured > 0
      ) {
        reportReadiness('completed');
        return next;
      }
    }
    // Let another explicit tap retry readiness; do not pack the general report
    // into an assumed window or report a budget overflow.
    throw new AiProviderSelectionError('apple-model-not-ready');
  } finally {
    clearTimeout(deadline);
    if (pause !== undefined) clearTimeout(pause);
    unlisten?.();
    dispose();
  }
}
