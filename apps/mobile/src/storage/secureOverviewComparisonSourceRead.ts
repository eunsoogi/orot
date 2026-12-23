import { AppState } from 'react-native';
import { bindLocalProtectedDataGeneration } from '../encounterReview/localEncounterProtection';
import {
  readOverviewComparisonSource,
  type OverviewComparisonSourceReader,
} from '../routes/overview/overviewComparisonSource';
import type { RunSecureOverviewChart } from './secureOverviewSelectedChartRead';

export function createSecureOverviewComparisonSourceRead(
  run: RunSecureOverviewChart,
): OverviewComparisonSourceReader {
  return async (source, signal, current) => {
    const active = () =>
      current() &&
      source.ownerCurrent() &&
      !signal.aborted &&
      AppState.currentState === 'active';
    if (!active()) return { status: 'unavailable' };
    const protection = bindLocalProtectedDataGeneration();
    if (!protection || !(await protection(active)) || !active())
      return { status: 'unavailable' };
    let value: Awaited<ReturnType<OverviewComparisonSourceReader>> = {
      status: 'unavailable',
    };
    const outcome = await run(
      tx => readOverviewComparisonSource(tx, source, signal, active),
      signal,
      result => {
        value = result;
      },
      true,
      undefined,
      undefined,
      false,
      { current: active },
    );
    return outcome === 'published' &&
      active() &&
      (await protection(active)) &&
      active()
      ? value
      : { status: 'unavailable' };
  };
}
