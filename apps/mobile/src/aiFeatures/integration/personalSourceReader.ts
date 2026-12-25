import type {
  LocalHealthEvidenceInventory,
  LocalHealthEvidenceRecord,
  LocalHealthEvidenceRepository,
} from '../../healthEvidence/localEvidenceRepository';
import type { UnloadedSources } from '../../healthEvidence/unloadedSources';
import type { EvidenceSourceReadResult } from './evidenceRegistry';
import { fingerprint } from './evidenceUtils';

type PersonalSourceInput = {
  readonly record: LocalHealthEvidenceInventory['records'][number];
  readonly recordFingerprint: string;
  readonly sourceIds: readonly string[];
  readonly recordsById: ReadonlyMap<
    string,
    readonly LocalHealthEvidenceInventory['records'][number][]
  >;
  readonly repository: LocalHealthEvidenceRepository;
  readonly externalHealthKitIds: boolean;
  readonly unloadedSources?: UnloadedSources;
};

/** `readSource` proves the exact cited row for new use. `openSaved` shows the
 * person who tapped the link the same rows as they are now. For both a record
 * is gone once it is marked as deleted, before its row goes. */
export const createPersonalSourceReaders = (input: PersonalSourceInput) => ({
  readSource: createPersonalSourceReader(input, false),
  openSaved: createPersonalSourceReader(input, true),
});

/** Reads the exact cited row and known local provenance rows without returning identifiers to model text. */
function createPersonalSourceReader(
  input: PersonalSourceInput,
  allowChanged: boolean,
): (signal: AbortSignal) => Promise<EvidenceSourceReadResult> {
  return async signal => {
    if (signal.aborted) return { status: 'unavailable' };
    const currentRecord = await input.repository.readRecord(
      input.record.kind,
      input.record.record.id,
      signal,
      { unmarkedOnly: true },
    );
    if (!currentRecord) return { status: 'missing' };
    if (!allowChanged && fingerprint(currentRecord) !== input.recordFingerprint)
      return { status: 'changed' };

    const records: LocalHealthEvidenceRecord[] = [
      {
        kind: input.record.kind,
        record: currentRecord,
      } as LocalHealthEvidenceRecord,
    ];
    let present: ReadonlySet<string> | undefined;
    for (const sourceId of input.sourceIds) {
      const candidates = input.recordsById.get(sourceId) ?? [];
      const dependencies = candidates.filter(
        candidate =>
          candidate.kind !== input.record.kind ||
          candidate.record.id !== input.record.record.id,
      );
      if (dependencies.length === 0) {
        const isSelfReference = candidates.some(
          candidate =>
            candidate.kind === input.record.kind &&
            candidate.record.id === input.record.record.id,
        );
        if (isSelfReference) continue;
        if (candidates.length === 0 && input.externalHealthKitIds) continue;
        if (allowChanged) continue;
        if (candidates.length === 0 && input.unloadedSources) {
          present ??= await input.unloadedSources.readPresent();
          if (signal.aborted) return { status: 'unavailable' };
          if (present.has(sourceId)) continue;
        }
        return { status: 'missing' };
      }
      if (dependencies.length !== 1) return { status: 'unavailable' };
      const expected = dependencies[0];
      if (!expected) return { status: 'unavailable' };
      const currentSource = await input.repository.readRecord(
        expected.kind,
        sourceId,
        signal,
        { unmarkedOnly: true },
      );
      if (!currentSource && allowChanged) continue;
      if (!currentSource) return { status: 'missing' };
      if (
        !allowChanged &&
        fingerprint(currentSource) !== fingerprint(expected.record)
      )
        return { status: 'changed' };
      records.push({
        kind: expected.kind,
        record: currentSource,
      } as LocalHealthEvidenceRecord);
    }
    return signal.aborted
      ? { status: 'unavailable' }
      : {
          status: 'available',
          document: { sourceKind: 'personal_record', records },
        };
  };
}
