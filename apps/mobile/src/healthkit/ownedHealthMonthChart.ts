import type { HealthObservationMonthChartLoader } from '@orot/storage';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';

type Month = Parameters<HealthObservationMonthChartLoader>;
export type OwnedHealthMonthChart = Readonly<{
  identity: object;
  current: () => boolean;
  confirm: (current: () => boolean) => Promise<boolean>;
  read: () => ReturnType<HealthObservationMonthChartLoader>;
}>;

export type HealthMonthChartLoader = HealthObservationMonthChartLoader & {
  /** null: native witness unavailable; undefined: actual denial/retirement. */
  openOwnedRead?: (
    category: Month[0],
    window: Month[1],
    current: () => boolean,
  ) => Promise<OwnedHealthMonthChart | null | undefined>;
};

/** Bind the already published secure repository, never a replacement obtained
 * on retry. Missing native witness retains the existing compatibility reader. */
export async function openOwnedHealthMonthChart(
  category: Month[0],
  window: Month[1],
  alive: () => boolean,
): Promise<OwnedHealthMonthChart | null | undefined> {
  const confirm = bindLocalProtectedDataGeneration();
  if (!confirm) return null;
  if (!(await confirm(alive))) return;
  const { openLocalStorage, isCurrentLocalRecordRepository } =
    require('../storage/secureDatabase') as typeof import('../storage/secureDatabase');
  if (!alive()) return;
  const repository = await openLocalStorage();
  const current = () => isCurrentLocalRecordRepository(repository);
  const prove = (owner: () => boolean) => confirm(() => owner() && current());
  if (!(await prove(alive))) return;
  return {
    identity: repository,
    current,
    confirm: prove,
    read: () => repository.listHealthObservationMonthChart(category, window),
  };
}
