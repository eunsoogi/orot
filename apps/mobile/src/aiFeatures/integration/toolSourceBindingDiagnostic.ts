import {
  readProviderDiagnosticsBridge,
  providerDiagnostic,
} from '../../providers/diagnostics';

type BindingStage = 'tool_event_bind_owner' | 'tool_event_bind_restore';

function enabled() {
  return readProviderDiagnosticsBridge() !== undefined;
}

/** Distinguish an exact protected owner read from source restoration when opted in.
 * Never pass the owner, restored source, SQL text or original exception to the sink. */
export function observeToolSourceBinding<T>(
  stage: BindingStage,
  work: () => Promise<T>,
): Promise<T> {
  if (!enabled()) return work();
  const report = (outcome: 'completed' | 'unavailable' | 'failed') => {
    try {
      providerDiagnostic('storage', stage, outcome);
    } catch {
      // Observation must not replace an original error or change source admission.
    }
  };
  return (async () => {
    try {
      const result = await work();
      report(result == null ? 'unavailable' : 'completed');
      return result;
    } catch (error) {
      report('failed');
      throw error;
    }
  })();
}
