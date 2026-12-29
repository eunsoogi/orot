import type { DiseaseHypothesisAnalysis } from '../../diseaseHypotheses/types';
import { readPossibilityPhotoSources } from '../../diseaseHypotheses/possibilityPhotoSources';
import type {
  SavedSymptomSummary,
  SymptomSummaryStorage,
} from '../../diseaseHypotheses/savedSummaries';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { readOwnedPossibilityPhoto } from './possibilityPhotoSourceReader';
import { fingerprint } from './evidenceUtils';
import { readOnPress } from './openAnswerSource';

type Owner = {
  current(): boolean;
  readAttestation(signal: AbortSignal): Promise<unknown>;
};

const owners = new WeakMap<DiseaseHypothesisAnalysis, Owner>();

/** Scope report-photo access to the exact rendered committed object and its admitted database. */
export function bindPossibilityPhotoDisplay(
  analysis: DiseaseHypothesisAnalysis,
  committed: SavedSymptomSummary,
  storage: Pick<SymptomSummaryStorage, 'readWithStatus'>,
  current: () => boolean,
) {
  if (
    !current() ||
    analysis.presentation !== undefined ||
    analysis.savedSummary?.status !== 'saved' ||
    analysis.savedSummary.id !== committed.id ||
    !readPossibilityPhotoSources(committed.analysis.possibilityPhotoSources)
  )
    return analysis;
  const revision = fingerprint(committed);
  owners.set(analysis, {
    current,
    async readAttestation(signal) {
      if (signal.aborted || !current()) return;
      const result = await storage.readWithStatus(committed.id);
      if (
        !result ||
        'status' in result ||
        result.sourceChanged ||
        signal.aborted ||
        !current() ||
        fingerprint(result.summary) !== revision
      )
        return;
      return result.summary.analysis.possibilityPhotoSources;
    },
  });
  return analysis;
}

export function possibilityPhotoDisplay(analysis?: DiseaseHypothesisAnalysis) {
  const owner = analysis && owners.get(analysis);
  const photos = readPossibilityPhotoSources(
    analysis?.possibilityPhotoSources,
  )?.photos;
  if (!owner || !photos || !owner.current()) return;
  return ownedPossibilityPhotoDisplay(photos, owner);
}

export function ownedPossibilityPhotoDisplay(
  photos: NonNullable<ReturnType<typeof readPossibilityPhotoSources>>['photos'],
  owner: Owner,
) {
  /** The report asks this by itself to know which photos it can offer. */
  const inspect = async (index: number, signal: AbortSignal) => {
    const photo = photos[index];
    if (!photo) return { status: 'missing' } as const;
    if (signal.aborted || !owner.current())
      return { status: 'unavailable' } as const;
    const native = createNativeProtectedDataWitness();
    if (
      !native?.isForeground() ||
      !(await native.confirmAvailable()) ||
      !native.isForeground() ||
      signal.aborted ||
      !owner.current()
    )
      return { status: 'unavailable' } as const;
    return readOwnedPossibilityPhoto(photo, signal, owner);
  };
  return {
    photos,
    current: owner.current,
    inspect,
    /** A press on a photo. A lock during the read is not a missing photo. */
    open: (index: number, signal: AbortSignal) =>
      readOnPress(signal, () => inspect(index, signal), {
        status: 'unavailable',
      } as const),
  };
}
