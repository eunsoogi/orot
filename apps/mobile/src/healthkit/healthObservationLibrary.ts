import {
  openOwnedHealthMonthChart,
  type HealthMonthChartLoader,
} from './ownedHealthMonthChart';
import type {
  HealthObservationPageFilter,
  HealthObservationPageLoader,
} from '@orot/storage';

/** Reads the records the app already saved; it never starts a HealthKit import. */
export async function listLocalHealthObservations() {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  const repository = await openLocalStorage();
  const observations = await repository.list('health_observation');
  return [...observations].sort((left, right) => {
    const byTime = right.effectiveAt.localeCompare(left.effectiveAt);
    return byTime || left.id.localeCompare(right.id);
  });
}

/** Loads only the next visible batch; reading never triggers a HealthKit import. */
async function readPage(
  cursor: import('@orot/storage').HealthObservationCursor | null = null,
  filter?: HealthObservationPageFilter,
) {
  const { openLocalStorage } = await import('../storage/secureDatabase');
  const repository = await openLocalStorage();
  // Decode at most 100 selected-type rows without walking unrelated Watch
  // history. Denser periods retain bounded pagination.
  return repository.listHealthObservationPage(
    cursor,
    filter ? 100 : 50,
    filter,
  );
}

/** Keep product overview and detail on one protected repository without
 * installing a chart reader on injected raw-page fixtures. */
export const listLocalHealthObservationPage: HealthObservationPageLoader =
  Object.defineProperty(readPage, 'readMonthChart', {
    enumerable: true,
    value: Object.defineProperty(
      (async (category, window) => {
        const { openLocalStorage } = await import('../storage/secureDatabase');
        return (await openLocalStorage()).listHealthObservationMonthChart(
          category,
          window,
        );
      }) satisfies HealthMonthChartLoader,
      'openOwnedRead',
      { enumerable: true, value: openOwnedHealthMonthChart },
    ),
  });
