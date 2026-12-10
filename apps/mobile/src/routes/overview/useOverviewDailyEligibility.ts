import { useEffect, useReducer, useState } from 'react';
import { todayIdentity } from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { AiFeatureServices } from '../../aiFeatures/integration/featureServices';
import { subscribeExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import { subscribeRecentSourceSaved } from '../../storage/recentSourceEvents';
import type { OverviewDailyReportState } from './readOverviewDailyReport';

type Preview = NonNullable<AiFeatureServices['dailyReport']>['preview'];

/** Preview only an exact empty saved-head with a live protected owner. Ordinary
 * app/tab activation does not request a preview for an already checked day. */
export function useOverviewDailyEligibility(
  read: OverviewDailyReportState,
  preview?: Preview,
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
    if (!preview || !day || !owner) return;
    const sourceSaved = subscribeRecentSourceSaved(invalidate);
    const healthChanged = subscribeExplicitHealthDataRefresh(invalidate);
    return () => {
      sourceSaved();
      healthChanged();
    };
  }, [day, owner, preview]);

  useEffect(() => {
    const identity = day ? todayIdentity() : null;
    if (!preview || !day || !owner?.() || !identity || identity.key !== day)
      return;
    const controller = new AbortController();
    const { signal } = controller;
    Promise.resolve()
      .then(() =>
        !signal.aborted && owner() ? preview(identity, signal) : undefined,
      )
      .then(
        value => {
          if (!signal.aborted && owner()) {
            setResult({
              day,
              owner,
              revision,
              hasRecords:
                value?.status === 'ready'
                  ? value.hasEligibleLocalRecords
                  : undefined,
            });
          }
        },
        () => undefined,
      );
    return () => controller.abort();
  }, [day, owner, preview, revision]);

  return owner?.() &&
    result?.owner === owner &&
    result.day === day &&
    result.revision === revision
    ? result.hasRecords
    : undefined;
}
