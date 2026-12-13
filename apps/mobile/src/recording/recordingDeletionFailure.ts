export class RecordingPartialDeletionError extends Error {
  override readonly name = 'RecordingPartialDeletionError';
}

export function recordingDeletionFailure(
  error: unknown,
): 'recording.library.partialDelete' | 'recording.library.deleteError' {
  return error instanceof RecordingPartialDeletionError
    ? 'recording.library.partialDelete'
    : 'recording.library.deleteError';
}
