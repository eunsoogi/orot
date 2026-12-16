import { providerDiagnostic } from '../diagnostics';

type Rejection = 'binding_consumed' | 'protection_changed';

function report(outcome: Rejection | 'native_invoked' | 'authority_lost') {
  try {
    providerDiagnostic(
      'daily_report',
      outcome === 'authority_lost'
        ? 'daily_report_data_tool_provider'
        : 'daily_report_data_tool_native_bridge',
      outcome,
    );
  } catch {
    // A diagnostic sink can neither replace the refusal nor change a native response.
  }
}

/** Closed bridge outcomes only. The JS call boundary is not an SDK generation receipt. */
export const dailyBridgeAudit = {
  authorityLost() {
    report('authority_lost');
  },
  epoch(value: unknown) {
    return typeof value === 'string' && /^[1-9]\d*$/.test(value)
      ? value
      : undefined;
  },
  reject(outcome: Rejection, error: Error) {
    report(outcome);
    return error;
  },
  called<T>(result: T): T {
    report('native_invoked');
    return result;
  },
};
