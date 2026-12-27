import type { EvidenceBatch, EvidenceReference } from '@orot/agent-runtime';
import { stableEvidenceReference } from './stableEvidenceReference';

type Entries = readonly {
  readonly alias: EvidenceReference;
  readonly original: EvidenceReference;
}[];

/** The IDs of the saved memories that an answer received. The registry also
 * lists search candidates, so an entry counts only when a batch holds it. */
export function readMemories(
  entries: Entries,
  batches: readonly EvidenceBatch[],
): readonly string[] {
  const received = new Set(
    batches.flatMap(batch => batch.items.map(stableEvidenceReference)),
  );
  return [
    ...new Set(
      entries
        .filter(
          ({ alias, original }) =>
            original.sourceKind === 'reviewed_memory' &&
            received.has(stableEvidenceReference(alias)),
        )
        .map(({ original }) => original.sourceId),
    ),
  ];
}

const failures = new WeakMap<object, readonly string[]>();

/** Capture how to continue an answer. When that is refused, the same error also
 * tells which memories the answer read, because no saved snapshot will. */
export async function namingReadMemories<T>(
  read: () => readonly string[],
  capture: () => Promise<T>,
): Promise<T> {
  try {
    return await capture();
  } catch (error) {
    try {
      if (error instanceof Error) failures.set(error, read());
    } catch {
      // The reason for the refusal matters more than the names.
    }
    throw error;
  }
}

/** Undefined when nothing says which memories the answer read. */
export const memoriesReadBefore = (error: unknown) =>
  error instanceof Error ? failures.get(error) : undefined;
