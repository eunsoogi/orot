import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type { SourceReader } from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { fingerprint, stableJson } from './evidenceUtils';
import type { AiFeatureLocalData } from './localData';

const unavailable = { status: 'unavailable' } as const;
type Records = readonly LocalHealthEvidenceRecord[];
export type OpenAnswerRecords = (used: Records) => SourceReader;

/** A tapped source gets a read of its own, for display only. Each press asks
 * the device again, so it opens after any number of locks, and nothing is read
 * while the data is protected. The check that a model needs is a different one
 * and still ends at the first lock. */
export const readForDisplay =
  (read: SourceReader): SourceReader =>
  async signal => {
    const confirm = bindLocalProtectedDataGeneration();
    const allowed = async () =>
      (await confirm?.(() => !signal.aborted)) === true;
    if (!(await allowed())) return unavailable;
    const result = await read(signal);
    // A lock during the read may have cut it short.
    return (await allowed()) ? result : unavailable;
  };

/** Opens exactly the records that the answer used. Only an edit or a deletion
 * of one of them closes the source. A setting, another record or the clock
 * decides what the next answer uses, not what this one used. */
export const openAnswerRecords =
  ({ repository }: Pick<AiFeatureLocalData, 'repository'>): OpenAnswerRecords =>
  used => {
    const expected = used.map(({ kind, record }) => ({
      kind,
      id: record.id,
      revision: fingerprint(record),
    }));
    return readForDisplay(async signal => {
      const records: LocalHealthEvidenceRecord[] = [];
      for (const { kind, id, revision } of expected) {
        const record = await repository.readRecord(kind, id, signal);
        if (!record) return { status: 'missing' };
        if (fingerprint(record) !== revision) return { status: 'changed' };
        records.push({ kind, record } as LocalHealthEvidenceRecord);
      }
      return {
        status: 'available',
        document: { sourceKind: 'personal_record', records },
      };
    });
  };

/** How a figure is read. A model gets the strict check again before every use;
 * the person's press opens the records of the answer. */
export const answerFigureReaders = (
  records: Records,
  revalidate: (signal: AbortSignal) => Promise<boolean>,
  open?: OpenAnswerRecords,
) => ({
  ...(open && { openSaved: open(records) }),
  validate: revalidate,
  async readSource(signal: AbortSignal): Promise<EvidenceSourceReadResult> {
    return (await revalidate(signal))
      ? {
          status: 'available',
          document: { sourceKind: 'personal_record', records },
        }
      : { status: 'changed' };
  },
});

/** Opens the earlier AI answer that this answer used, as it was saved. */
export const openAnswerResult = (
  open: () => Promise<EvidenceSourceReadResult>,
  used: unknown,
): SourceReader =>
  readForDisplay(async () => {
    const result = await open();
    return result.status !== 'available' ||
      !('conversation' in result.document) ||
      stableJson(result.document.conversation) === stableJson(used)
      ? result
      : { status: 'changed' };
  });
