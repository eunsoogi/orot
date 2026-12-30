import { retainedRecords } from './retainedMaterial';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import type { LocalHealthEvidenceRecord } from '../../healthEvidence/localEvidenceRepository';
import type { SourceReader } from './evidenceRegistry';
import type { EvidenceSourceReadResult } from './evidenceSourceDocument';
import { fingerprint, stableJson } from './evidenceUtils';
import type { AiFeatureLocalData } from './localData';

const unavailable = { status: 'unavailable' } as const;
type Records = readonly LocalHealthEvidenceRecord[];
/** The identity of one record that an answer used, as a saved answer keeps it. */
type UsedRecord = {
  readonly kind: string;
  readonly id: string;
  readonly revision: string;
};
export type OpenAnswerRecords = (used: Records) => SourceReader;

/** Asks the device whether protected data can be read now. The answer of one
 * check stays true only until the next lock. */
export function protectedDataCheck() {
  const confirm = bindLocalProtectedDataGeneration();
  return async (signal: AbortSignal) =>
    (await confirm?.(() => !signal.aborted)) === true;
}

/** Runs what a press reads, unless the device protects its data. Each press
 * asks the device again, so it works after any number of locks. The check that
 * a model needs is a different one and still ends at the first lock. */
export async function readOnPress<T, L>(
  signal: AbortSignal,
  read: () => Promise<T>,
  locked: L,
): Promise<T | L> {
  const allowed = protectedDataCheck();
  if (!(await allowed(signal))) return locked;
  // A lock during the read may have cut it short or made it fail.
  try {
    const result = await read();
    return (await allowed(signal)) ? result : locked;
  } catch (error) {
    if (await allowed(signal)) throw error;
    return locked;
  }
}

/** A tapped source gets a read of its own, for display only. */
export const readForDisplay =
  (read: SourceReader): SourceReader =>
  signal =>
    readOnPress(signal, () => read(signal), unavailable);

/** Opens exactly the records that the answer used. Only an edit or a deletion
 * of one of them closes the source. A setting, another record or the clock
 * decides what the next answer uses, not what this one used. */
export const openAnswerRecords =
  (data: Pick<AiFeatureLocalData, 'repository'>): OpenAnswerRecords =>
  used =>
    openUsedRecords(
      data,
      used.map(({ kind, record }) => ({
        kind,
        id: record.id,
        revision: fingerprint(record),
      })),
    );

/** The same for an answer that was saved with the identity of its records. */
export const openUsedRecords = (
  { repository }: Pick<AiFeatureLocalData, 'repository'>,
  used: readonly UsedRecord[],
): SourceReader =>
  readForDisplay(async signal => {
    const records: LocalHealthEvidenceRecord[] = [];
    for (const { kind, id, revision } of used) {
      const record = await repository.readRecord(
        kind as LocalHealthEvidenceRecord['kind'],
        id,
        signal,
      );
      if (!record) return { status: 'missing' };
      if (fingerprint(record) !== revision) return { status: 'changed' };
      records.push({ kind, record } as LocalHealthEvidenceRecord);
    }
    return {
      status: 'available',
      document: { sourceKind: 'personal_record', records },
    };
  });

/** How a figure is read. A model gets the strict check again before every use;
 * the person's press opens the records of the answer. */
export const answerFigureReaders = (
  records: Records,
  revalidate: (signal: AbortSignal) => Promise<boolean>,
  open?: OpenAnswerRecords,
) => ({
  ...(open && { openSaved: open(records) }),
  retained: retainedRecords(records),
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
