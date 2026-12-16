import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { sqliteFailureLabel } from '../storage/storageFailureDetail';

type ProtectedDataWitness = ReturnType<typeof createNativeProtectedDataWitness>;

// The native bridges reject a locked read with this code and text.
const refusalCode = 'E_PROTECTED_DATA_UNAVAILABLE';
const refusalText = /protected data (?:is )?unavailable/i;
// SQLite primary results for a file the OS will not open or read (IOERR, CANTOPEN).
const fileAccessCodes = new Set([10, 14]);

function fileAccessFailure(error: unknown) {
  const label = sqliteFailureLabel(error);
  if (label === 'IOERR' || label === 'CANTOPEN') return true;
  const numeric = label?.startsWith('CODE_') ? Number(label.slice(5)) : NaN;
  // eslint-disable-next-line no-bitwise -- an extended code keeps its primary result in the low byte.
  return Number.isInteger(numeric) && fileAccessCodes.has(numeric & 0xff);
}

/** Whether a History read was refused because protected data is unavailable
 * (the device locked), judged from the read's own failure, never from the app
 * phase. An explicit refusal counts at once. A file-access SQLite failure
 * counts only when the native witness confirms protected data is unavailable;
 * any other failure is a real storage error. */
export async function isProtectedReadRefusal(
  error: unknown,
  witness: ProtectedDataWitness = createNativeProtectedDataWitness(),
) {
  const code =
    error && typeof error === 'object'
      ? (error as { code?: unknown }).code
      : undefined;
  const message =
    error instanceof Error
      ? error.message
      : typeof error === 'string'
        ? error
        : '';
  if (code === refusalCode || refusalText.test(message)) return true;
  if (!fileAccessFailure(error) || !witness) return false;
  return (await witness.readAvailability()) === false;
}
