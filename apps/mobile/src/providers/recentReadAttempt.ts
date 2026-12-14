import { readProviderDiagnosticsBridge } from './diagnostics';

type Stage =
  'admission' | 'source_read' | 'reproof' | 'agent_catalog' | 'first_row';
type Outcome =
  | 'started'
  | 'completed'
  | 'cancelled'
  | 'unavailable'
  | 'stale_evidence'
  | 'failed';
type Attempt = { token: number; painted: boolean };

let sequence = 0;
const readers = new WeakMap<AbortSignal, Attempt>();
const pageRows = new WeakMap<object, Attempt>();

export function recentReadAttemptEnabled() {
  return readProviderDiagnosticsBridge() !== undefined;
}

/** Allocate only under native opt-in. Tokens are process-local and carry no row identity. */
export function startRecentReadAttempt(signal: AbortSignal) {
  if (!recentReadAttemptEnabled()) return;
  readers.set(signal, { token: ++sequence, painted: false });
}

function report(attempt: Attempt | undefined, stage: Stage, outcome: Outcome) {
  if (!attempt) return;
  try {
    readProviderDiagnosticsBridge()?.reportRecentAttempt?.(
      stage,
      outcome,
      attempt.token,
      Math.floor(performance.now()),
    );
  } catch {
    // Diagnostics are outside the read and publication contract.
  }
}

export function traceRecentReadAttempt(
  signal: AbortSignal | undefined,
  stage: Stage,
  outcome: Outcome,
) {
  report(signal && readers.get(signal), stage, outcome);
}

export function bindRecentDiagnosticPage(
  signal: AbortSignal,
  rows: readonly object[],
) {
  const attempt = readers.get(signal);
  if (attempt) for (const row of rows) pageRows.set(row, attempt);
}

/** Record a contributing first page once React commits an uncovered prefix. */
export function traceRecentFirstRow(row: object) {
  const attempt = pageRows.get(row);
  if (!attempt || attempt.painted) return;
  attempt.painted = true;
  report(attempt, 'first_row', 'completed');
}
