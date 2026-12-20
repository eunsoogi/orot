import type { HealthObservationMonthChartLoader } from '@orot/storage';
import { useMemo } from 'react';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { createHealthMetricTransportDrain } from './healthMetricReadOwner';

type Month = Parameters<HealthObservationMonthChartLoader>;
export type OwnedHealthMonthChart = Readonly<{
  identity: object;
  current: () => boolean;
  confirm: (current: () => boolean) => Promise<boolean>;
  read: () => ReturnType<HealthObservationMonthChartLoader>;
}>;

/** Only an explicitly closed native gate can suspend an unfinished attempt. */
export const closedHealthMonthChartProtection = Symbol(
  'protected chart closed',
);
type ChartAdmission =
  | OwnedHealthMonthChart
  | typeof closedHealthMonthChartProtection
  | null
  | undefined;

export type HealthMonthChartLoader = HealthObservationMonthChartLoader & {
  /** null means no witness; undefined is an unwitnessed denial or retirement. */
  openOwnedRead?: (
    category: Month[0],
    window: Month[1],
    current: () => boolean,
  ) => Promise<ChartAdmission>;
};

type ChartReadKey = readonly [
  Month[0],
  string,
  string,
  HealthMonthChartLoader['openOwnedRead'],
  HealthMonthChartLoader | undefined,
];

export function useOwnedHealthMonthChartKey(
  metric: Month[0],
  load: HealthMonthChartLoader,
  window: Month[1],
) {
  const open = load.openOwnedRead;
  const { fromInclusive: start, toInclusive: end } = window;
  const unowned = open ? undefined : load;
  return useMemo(
    () => [metric, start, end, open, unowned] as const,
    [metric, start, end, open, unowned],
  );
}

export type HealthMonthChartDrain = {
  key: ChartReadKey;
  load: HealthMonthChartLoader;
  revision: number;
  drain: ReturnType<typeof createHealthMetricTransportDrain>;
};

/** Settings' explicit refresh moves a rolling window for the same chart. Keep
 * only its interrupted SQL, not drains from different loaders or date choices. */
export function bindHealthMonthChartDrain(
  binding: { current: HealthMonthChartDrain | undefined },
  key: ChartReadKey,
  load: HealthMonthChartLoader,
  revision: number,
) {
  const prior = binding.current;
  const sameScope =
    prior !== undefined &&
    prior.load === load &&
    prior.key[0] === key[0] &&
    prior.key[3] === key[3] &&
    (prior.revision !== revision ||
      (prior.key[1] === key[1] && prior.key[2] === key[2]));
  const drain = sameScope ? prior.drain : createHealthMetricTransportDrain();
  binding.current = { key, load, revision, drain };
  return drain;
}

/** Bind the already published secure repository, never a replacement obtained
 * on retry. Missing native witness retains the existing compatibility reader. */
export async function openOwnedHealthMonthChart(
  category: Month[0],
  window: Month[1],
  alive: () => boolean,
): Promise<ChartAdmission> {
  const confirm = bindLocalProtectedDataGeneration();
  if (!confirm) return null;
  if (!(await confirm(alive))) {
    if (!alive()) return;
    // The sticky generation proof is still required. A snapshot only explains a
    // denial: on genuine unlock the hook must obtain a distinct fresh proof.
    const available =
      await createNativeProtectedDataWitness()?.readAvailability();
    if (available === false && alive()) return closedHealthMonthChartProtection;
    return;
  }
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
