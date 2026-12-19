import type { EvidenceChunk } from '@orot/rag';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceQueries';
import type { LocalHealthEvidenceRepository } from '../../healthEvidence/localEvidenceRepository';
import type {
  EvidenceValidationContext,
  ReadValidationChunks,
} from './evidenceValidationContext';

type Observation = Extract<
  LocalHealthEvidenceRecord,
  { kind: 'health_observation' }
>['record'];
type CapturedObservationLookup = (
  chunks: readonly EvidenceChunk[],
  identity: string,
) =>
  | {
      readonly record: Observation | undefined;
      readonly current: () => boolean;
    }
  | undefined;
const readCapturedObservation = new WeakMap<
  ReadValidationChunks,
  CapturedObservationLookup
>();

/** A specific Pattern reader exposes the exact decoded row that produced
 * this same batch's chunk, not a source cache or owner token. */
export function bindPatternObservationRowProof(
  reader: ReadValidationChunks,
  recordFor: CapturedObservationLookup,
) {
  readCapturedObservation.set(reader, recordFor);
}

export async function currentPersonalEvidenceRecord(
  input: {
    readonly loadCurrentPersistedChunksFor?: ReadValidationChunks;
    readonly repository: LocalHealthEvidenceRepository;
  },
  entry: LocalHealthEvidenceRecord,
  signal: AbortSignal,
  context: EvidenceValidationContext,
) {
  const reader = input.loadCurrentPersistedChunksFor;
  if (entry.kind === 'health_observation' && reader) {
    const lookup = readCapturedObservation.get(reader);
    const id = entry.record.id;
    const selected =
      lookup &&
      context.requireCurrent &&
      context.readSelectedChunks?.(reader, { kind: entry.kind, id }, signal);
    // When admitted, a missing or obsolete current row denies. Never backfill
    // an unavailable batch member using a different validation transaction.
    if (lookup && selected) {
      const proof = lookup(await selected, id);
      if (proof) {
        context.requireCurrent?.(proof.current);
        return signal.aborted || !proof.current() ? undefined : proof.record;
      }
    }
  }
  return input.repository.readRecord(entry.kind, entry.record.id, signal);
}
