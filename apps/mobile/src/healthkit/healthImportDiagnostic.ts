/** Opt-in synthetic fixture observations carry only fixed, content-free categories. */
export type HealthImportDiagnostic =
  | 'fixture_ready'
  | 'fixture_scope_mismatch'
  | 'authorization_started'
  | 'authorization_failed'
  | 'authorization_completed'
  | 'import_failed'
  | 'status_write_failed'
  | 'sync_failed_after_selection';

const allowed: ReadonlySet<string> = new Set<HealthImportDiagnostic>([
  'fixture_ready',
  'fixture_scope_mismatch',
  'authorization_started',
  'authorization_failed',
  'authorization_completed',
  'import_failed',
  'status_write_failed',
  'sync_failed_after_selection',
]);

let listener: ((event: HealthImportDiagnostic) => void) | undefined;

/** The fixture owns the listener and removes it when its test process retires. */
export function observeHealthImportDiagnostics(
  next: (event: HealthImportDiagnostic) => void,
): () => void {
  listener = next;
  return () => {
    if (listener === next) listener = undefined;
  };
}

/** Diagnostics must never change the outcome of HealthKit or storage work. */
export function reportHealthImportDiagnostic(event: HealthImportDiagnostic) {
  if (!allowed.has(event)) return;
  try {
    listener?.(event);
  } catch {
    // A test observer cannot change a real operation's result.
  }
}
