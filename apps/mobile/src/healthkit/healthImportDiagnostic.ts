/** Opt-in synthetic fixture observations carry only fixed, content-free categories. */
export type HealthImportDiagnostic =
  | 'fixture_ready'
  | 'fixture_scope_mismatch'
  | 'authorization_started'
  | 'authorization_failed'
  | 'authorization_completed'
  | 'import_failed'
  | 'anchor_recovery_stalled'
  | 'status_write_failed'
  | 'sync_failed_after_selection'
  | `status_write_${HealthImportStatusWriteBoundary}`;

export type HealthImportStatusWriteBoundary =
  | 'owner'
  | 'reader_drain'
  | 'schema'
  | 'statement'
  | 'settlement'
  | 'repository';

const allowed: ReadonlySet<string> = new Set<HealthImportDiagnostic>([
  'fixture_ready',
  'fixture_scope_mismatch',
  'authorization_started',
  'authorization_failed',
  'authorization_completed',
  'import_failed',
  'anchor_recovery_stalled',
  'status_write_failed',
  'sync_failed_after_selection',
  'status_write_owner',
  'status_write_reader_drain',
  'status_write_schema',
  'status_write_statement',
  'status_write_settlement',
  'status_write_repository',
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
