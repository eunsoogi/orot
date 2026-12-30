import { parseRecord, type RecordKind, type RecordMap } from '@orot/storage';

/** Exact row decoding and cancellation checks without any source-visibility orchestration. The callers still own query admission and source validation. */
export type LocalHealthEvidenceRecord = {
  [K in RecordKind]: { readonly kind: K; readonly record: RecordMap[K] };
}[RecordKind];

export function checkHealthEvidenceAbort(signal?: AbortSignal): void {
  if (signal?.aborted) {
    const error = new Error('The local evidence query was cancelled.');
    error.name = 'AbortError';
    throw error;
  }
}

export function decodeHealthEvidenceRecord<K extends RecordKind>(
  kind: K,
  row: Record<string, unknown>,
): LocalHealthEvidenceRecord {
  if (
    typeof row.id !== 'string' ||
    typeof row.payload_json !== 'string' ||
    typeof row.payload_bytes !== 'number' ||
    !Number.isSafeInteger(row.payload_bytes) ||
    row.payload_bytes < 0
  ) {
    throw new Error(`A stored ${kind} record could not be read safely.`);
  }
  let record: RecordMap[K];
  try {
    record = parseRecord(kind, JSON.parse(row.payload_json) as unknown);
  } catch {
    throw new Error(`A stored ${kind} record is invalid.`);
  }
  if (record.id !== row.id) {
    throw new Error(`A stored ${kind} record has a mismatched ID.`);
  }
  return { kind, record } as LocalHealthEvidenceRecord;
}
