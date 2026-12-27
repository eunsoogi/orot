import type { requireSelectedAi } from './provider';

/** Who receives a picked source, as shown when the user confirms sending it. */
export type RecordingRecipient = {
  readonly providerId: string;
  readonly modelId: string;
  readonly recipient: string;
  readonly remoteProcessing: boolean;
};

export function recordingSelectionRecipient(
  selected: ReturnType<typeof requireSelectedAi>,
): RecordingRecipient {
  return {
    providerId: selected.provider.id,
    modelId: selected.modelId,
    recipient: selected.recipient,
    remoteProcessing: selected.remoteProcessing,
  };
}

export function sameRecordingRecipient(
  a: RecordingRecipient,
  b: RecordingRecipient,
): boolean {
  return (
    a.providerId === b.providerId &&
    a.modelId === b.modelId &&
    a.recipient === b.recipient &&
    a.remoteProcessing === b.remoteProcessing
  );
}
