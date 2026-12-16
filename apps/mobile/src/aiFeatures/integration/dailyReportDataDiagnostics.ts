import { providerDiagnostic } from '../../providers/diagnostics';
import type { Outcome, Stage } from '../../providers/diagnosticTypes';

type DataStage = Extract<Stage, `daily_report_data_${string}`>;

/** Observe elapsed boundaries only. Never attach source details or let the optional sink change a report. */
export async function observeDailyReportData<T>(
  stage: DataStage,
  signal: AbortSignal,
  work: () => Promise<T>,
) {
  const report = (
    outcome: 'started' | 'completed' | 'cancelled' | 'failed',
  ) => {
    try {
      providerDiagnostic('daily_report', stage, outcome);
    } catch {
      // Observation is not an authorization or a production failure.
    }
  };
  report('started');
  try {
    const result = await work();
    report(signal.aborted ? 'cancelled' : 'completed');
    return result;
  } catch (error) {
    report(signal.aborted ? 'cancelled' : 'failed');
    throw error;
  }
}

/** The fresh report owns this initial snapshot; an unchanged reproof is observed separately. */
export function observeInitialDailyReportSnapshot<T>(
  signal: AbortSignal,
  work: () => Promise<T>,
) {
  return observeDailyReportData('daily_report_data_snapshot', signal, work);
}

/** No extra read. The already-required local proof after provider output is not inference time. */
export function postProviderProof<T>(
  signal: AbortSignal,
  refresh: (signal: AbortSignal) => Promise<T>,
) {
  return observeDailyReportData('daily_report_data_post_provider', signal, () =>
    refresh(signal),
  );
}

const closedProviderFailures = [
  'invalid_request',
  'context_limit',
  'unsupported_capability',
  'safety_refusal',
  'internal_error',
  'provider_unavailable',
] as const;

type ProtectedDailyStage = Extract<Stage, `daily_report_data_tool_${string}`>;

/** Inspect only own data properties. Unknown errors, getters, and proxies
 * remain generic; diagnostic exceptions cannot replace the original error. */
function closedProviderFailure(error: unknown): Outcome {
  try {
    if (error && typeof error === 'object') {
      const value: unknown = Object.getOwnPropertyDescriptor(
        error,
        'code',
      )?.value;
      const code = closedProviderFailures.find(item => item === value);
      return code === 'context_limit' ? 'budget_exceeded' : (code ?? 'failed');
    }
  } catch {
    // An optional observer may not surface a bad descriptor or proxy.
  }
  return 'failed';
}

/** Synchronous observation only; never introduce a scheduling boundary. */
export function traceDailyProtectedStage(
  phase: 'callback_proof' | 'result' | 'fence' | 'provider',
  outcome:
    'started' | 'completed' | 'unavailable' | 'failed' | 'authority_lost',
  error?: unknown,
) {
  const stage: ProtectedDailyStage = `daily_report_data_tool_${phase}`;
  try {
    providerDiagnostic(
      'daily_report',
      stage,
      phase === 'provider' && outcome === 'failed'
        ? closedProviderFailure(error)
        : outcome,
    );
  } catch {
    // The sink may not change the protected result or original exception.
  }
}
