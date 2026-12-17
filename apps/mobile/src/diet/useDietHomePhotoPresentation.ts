import type { DietSession, DietSessionState } from './dietSession';
import { useMealPhotoFiles } from './useMealPhotoFiles';
import { useDietNeighbourPreparation } from './useDietNeighbourPreparation';
import { useDietDay } from './useDietDay';
import type { useDietHomeTabAuthority } from './useDietHomeTabAuthority';

/** Keep the warm photo receipt within the same active, recovered date owner. */
export function useDietHomePhotoPresentation(
  { repository, state }: ReturnType<typeof useDietHomeTabAuthority>['input'],
  {
    state: day,
    recent,
    photoRecoverySettled,
    settledRevision,
  }: ReturnType<typeof useDietDay>,
  active: boolean,
  retained: boolean,
  canAct: () => boolean,
) {
  const stampRetention =
    recent && settledRevision === state.revision && day.status === 'ready'
      ? { day: state.date, revision: state.revision, cache: recent }
      : undefined;
  const files = useMealPhotoFiles(
    repository,
    day.status === 'ready'
      ? day.day.meals.flatMap(stored => stored.photos.map(photo => photo.id))
      : [],
    photoRecoverySettled,
    retained
      ? { revision: state.revision, enabled: active, current: canAct }
      : undefined,
    stampRetention,
  );
  const photoReadiness = useDietNeighbourPreparation({
    cache: stampRetention?.cache,
    repository,
    date: state.date,
    day,
    filesReady: files !== null,
    canAct: () => active && canAct(),
  });
  return { files, stampRetention, photoReadiness };
}

/** Refuse callbacks whose date or write generation has already moved. */
export function dietPhotoDateCurrent(
  live: DietSessionState,
  expected: DietSessionState,
) {
  return live.date === expected.date && live.revision === expected.revision;
}

/** Only the Diet tab keeps multiple protected day receipts in memory. */
export function useDietHomeDay(
  { repository, state }: ReturnType<typeof useDietHomeTabAuthority>['input'],
  adopt: DietSession | undefined,
  canPresent: () => boolean,
) {
  return useDietDay(repository, state.date, state.revision, {
    adopt,
    canPresent,
    remember: true,
  });
}
