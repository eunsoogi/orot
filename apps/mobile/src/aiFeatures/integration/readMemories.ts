import type { AnswerReads } from './answerReads';
import type { EvidenceReference } from '@orot/agent-runtime';
import { stableEvidenceReference } from './stableEvidenceReference';

type Entries = readonly {
  readonly alias: EvidenceReference;
  readonly original: EvidenceReference;
}[];

/** The IDs of the saved memories that an answer received. The registry also
 * lists search candidates, so an entry counts only when a batch holds it. */
export function readMemories(
  entries: Entries,
  batches: readonly { readonly items: readonly EvidenceReference[] }[],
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

/** What an answer had read when its capture was refused. */
export interface ReadBefore {
  readonly memories: readonly string[];
  /** Undefined when a source that it read has no stored identity. */
  readonly reads?: AnswerReads;
}

const failures = new WeakMap<object, ReadBefore>();

/** Capture how to continue an answer. When that is refused, the same error also
 * tells what the answer read, because no saved snapshot will. */
export async function namingWhatWasRead<T>(
  memories: () => readonly string[],
  reads: () => AnswerReads,
  capture: () => Promise<T>,
): Promise<T> {
  try {
    return await capture();
  } catch (error) {
    // The reason for the refusal matters more than the names.
    const known = <V>(read: () => V) => {
      try {
        return read();
      } catch {
        return undefined;
      }
    };
    const named = known(memories);
    if (error instanceof Error && named)
      failures.set(error, { memories: named, reads: known(reads) });
    throw error;
  }
}

/** Undefined when nothing says what the answer read. */
export const readBefore = (error: unknown) =>
  error instanceof Error ? failures.get(error) : undefined;
