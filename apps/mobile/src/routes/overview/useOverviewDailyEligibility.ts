import { useEffect, useReducer, useState } from 'react';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { subscribeExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { subscribeRecentSourceSaved } from '../../storage/recentSourceEvents';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

type Check = AiFeatureServices['overviewDailyEligibility'];

/** Check only an exact empty saved-head with a live protected owner. Ordinary
 * app/tab activation does not request a check for an already checked day. */
export function useOverviewDailyEligibility(
  read: OverviewDailyReportState,
  check?: Check,
) {
  const [revision, invalidate] = useReducer((value: number) => value + 1, 0);
  const [result, setResult] = useState<{
    day: string;
    owner: () => boolean;
    revision: number;
    hasRecords: boolean | undefined;
  }>();
  const owner = read.status === 'empty' ? read.presentationOwner : undefined;
  const day = owner ? todayIdentity()?.key : undefined;
  useEffect(() => {
    if (!check || !day || !owner) return;
    const sourceSaved = subscribeRecentSourceSaved(invalidate);
    const healthChanged = subscribeExplicitHealthDataRefresh(invalidate);
    return () => {
      sourceSaved();
      healthChanged();
    };
  }, [day, owner, check]);

  useEffect(() => {
    const identity = day ? todayIdentity() : null;
    if (!check || !day || !owner?.() || !identity || identity.key !== day)
      return;
    const controller = new AbortController();
    const { signal } = controller;
    Promise.resolve()
      .then(() =>
        !signal.aborted && owner() ? check(identity, signal) : undefined,
      )
      .then(
        value => {
          if (!signal.aborted && owner()) {
            setResult({
              day,
              owner,
              revision,
              hasRecords: value,
            });
          }
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [day, owner, check, revision]);

  return owner?.() &&
    result?.owner === owner &&
    result.day === day &&
    result.revision === revision
    ? result.hasRecords
    : undefined;
}
