import { readProviderDiagnosticsBridge } from '../../providers/diagnostics';

let sequence = 0;

/** Share a process-local number between one read and its accepted publication.
 * No source identifier, row value or error can reach the native sink. */
export async function observeOverviewReturnRead<Args extends unknown[], Result>(
  publish: (...args: Args) => unknown,
  read: (publish: (...args: Args) => void) => Promise<Result>,
): Promise<Result> {
  const diagnostics = readProviderDiagnosticsBridge();
  if (!diagnostics) return read(publish);
  const attempt = String(++sequence);
  const report = (stage: 'read_started' | 'read_finished' | 'publication') => {
    try {
      diagnostics.report('overview_return_read', stage, attempt);
    } catch {
      // Optional tracing cannot alter source admission or the result.
    }
  };
  report('read_started');
  try {
    return await read((...args) => {
      if (publish(...args) === true) report('publication');
    });
  } finally {
    report('read_finished');
  }
}
