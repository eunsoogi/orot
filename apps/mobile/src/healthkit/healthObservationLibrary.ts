import {
  openOwnedHealthMonthChart,
  type HealthMonthChartLoader,
} from './ownedHealthMonthChart';
import type {
  HealthObservationPageFilter,
  HealthObservationCursor,
  HealthObservationPage,
  HealthObservationPageLoader,
} from '@orot/storage';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';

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

type PageAuthority = {
  admit(repository: object): boolean;
  protectedCommit: boolean;
};

export type OwnedHealthObservationPageLoader = HealthObservationPageLoader & {
  readonly readOwnedPage?: (
    cursor: HealthObservationCursor | null,
    filter: HealthObservationPageFilter,
    authority: PageAuthority,
  ) => Promise<HealthObservationPage>;
};

/** Loads only the next visible batch; reading never triggers a HealthKit import.
 * A receipt-bound read proves the exact reader before and after transport. */
async function readPage(
  cursor: HealthObservationCursor | null = null,
  filter?: HealthObservationPageFilter,
  authority?: PageAuthority,
) {
  const { openLocalStorage, isCurrentLocalRecordRepository } =
    await import('../storage/secureDatabase');
  const repository = await openLocalStorage();
  const current = () =>
    !authority ||
    (isCurrentLocalRecordRepository(repository) && authority.admit(repository));
  const confirm = authority?.protectedCommit
    ? bindLocalProtectedDataGeneration()
    : null;
  const admitted = async () =>
    current() &&
    (!authority?.protectedCommit || (confirm && (await confirm(current)))) &&
    current();
  if (authority && !(await admitted()))
    throw new Error('Health records owner expired.');
  // Decode at most 100 selected-type rows without walking unrelated Watch
  // history. Denser periods retain bounded pagination.
  const page = await repository.listHealthObservationPage(
    cursor,
    filter ? 100 : 50,
    filter,
  );
  if (authority && !(await admitted()))
    throw new Error('Health records owner expired.');
  return page;
}

/** Keep product overview and detail on one protected repository without
 * installing a chart reader on injected raw-page fixtures. */
export const listLocalHealthObservationPage: OwnedHealthObservationPageLoader =
  Object.assign(
    Object.defineProperty(readPage, 'readMonthChart', {
      enumerable: true,
      value: Object.defineProperty(
        (async (category, window) => {
          const { openLocalStorage } =
            await import('../storage/secureDatabase');
          return (await openLocalStorage()).listHealthObservationMonthChart(
            category,
            window,
          );
        }) satisfies HealthMonthChartLoader,
        'openOwnedRead',
        { enumerable: true, value: openOwnedHealthMonthChart },
      ),
    }),
    { readOwnedPage: readPage },
  );
