import {
  readProviderDiagnosticsBridge,
  providerDiagnostic,
} from '../providers/diagnostics';

type Phase = 'prepare' | 'admission' | 'authority' | 'persist' | 'settlement';
type End = 'completed' | 'failed';

function report(phase: Phase, status: 'started' | End) {
  try {
    providerDiagnostic('storage', `conversation_save_${phase}`, status);
  } catch {
    // A diagnostic sink must never change a protected storage outcome.
  }
}

/** One short fixed sequence per opted-in save. */
export function beginConversationSave() {
  try {
    if (!readProviderDiagnosticsBridge()) return undefined;
  } catch {
    return undefined;
  }
  let phase: Phase = 'prepare';
  report(phase, 'started');
  return {
    advance(next: Phase, outcome: End = 'completed') {
      report(phase, outcome);
      phase = next;
      report(phase, 'started');
    },
    finish(outcome: End) {
      report(phase, outcome);
    },
  };
}
