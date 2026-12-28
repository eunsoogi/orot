import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { stableJson } from './evidenceUtils';
import { RetainedSourceInvalidError } from './retainedSourceError';

export type CaptureFinalStatus =
  'current' | 'changed' | 'unavailable' | 'cancelled';

/** A retry can reread an unavailable source, never a proven retired identity. */
export function combineCaptureFinalStatus(
  left: CaptureFinalStatus,
  right: CaptureFinalStatus,
): CaptureFinalStatus {
  if (left === 'cancelled' || right === 'cancelled') return 'cancelled';
  if (left === 'changed' || right === 'changed') return 'changed';
  if (left === 'unavailable' || right === 'unavailable') return 'unavailable';
  return 'current';
}

export function captureReadStatus(
  read: EvidenceSourceReadResult,
): CaptureFinalStatus {
  if (read.status === 'available') return 'current';
  return read.status === 'unavailable' ? 'unavailable' : 'changed';
}

/** The final strict read must prove the same admitted source, not merely return
 * another available one. Preserve the live reader's actual failure status. */
export function compareFinalCaptureRead(
  previous: EvidenceSourceReadResult | undefined,
  latest: EvidenceSourceReadResult,
): EvidenceSourceReadResult {
  if (!previous) return { status: 'changed' };
  if (previous.status === 'missing' || previous.status === 'changed')
    return previous;
  if (latest.status !== 'available') return latest;
  if (previous.status !== 'available') return previous;
  const unchanged =
    previous.document.sourceKind === 'generated_artifact' &&
    latest.document.sourceKind === 'generated_artifact'
      ? latest.document.sourceStatus !== 'changed' &&
        previous.document.sourceStatus === latest.document.sourceStatus &&
        stableJson(previous.document.metadata) ===
          stableJson(latest.document.metadata)
      : stableJson(previous.document) === stableJson(latest.document);
  return unchanged ? latest : { status: 'changed' };
}

type CaptureRows<T> =
  | { status: 'current'; rows: T }
  | { status: Exclude<CaptureFinalStatus, 'current'> };

/** Only an actual read by the still-owned stock callback can be temporarily
 * unavailable. A custom reader exception grants no retry authority. */
export async function readOwnedCaptureRows<T>(
  signal: AbortSignal,
  current: () => boolean,
  owned: () => boolean,
  read: () => T | Promise<T>,
): Promise<CaptureRows<T>> {
  if (signal.aborted) return { status: 'cancelled' };
  if (!current()) return { status: 'changed' };
  const wasOwned = owned();
  try {
    const rows = await read();
    if (signal.aborted) return { status: 'cancelled' };
    if (!current() || (wasOwned && !owned())) return { status: 'changed' };
    return { status: 'current', rows };
  } catch (error) {
    if (signal.aborted) return { status: 'cancelled' };
    if (
      !current() ||
      (wasOwned && !owned()) ||
      error instanceof RetainedSourceInvalidError
    )
      return { status: 'changed' };
    if (!wasOwned || !owned()) throw error;
    return { status: 'unavailable' };
  }
}

/** A rejected initial owner cannot produce a partially valid batch. */
export function refuseCapturePreparation(
  count: number,
  status: Exclude<CaptureFinalStatus, 'current'>,
) {
  return {
    results: Array.from({ length: count }, (): EvidenceSourceReadResult => ({
      status: status === 'changed' ? 'changed' : 'unavailable',
    })),
    finish: async () => status,
  };
}
