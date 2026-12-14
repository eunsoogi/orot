import { beginColdOverviewSteps } from '../../appEntry/coldOverviewTrace';
import { useEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { subscribeToAppStateChanges } from '../../appEntry/appForeground';
import { useAppRuntimeActive } from '../../appEntry/AppRuntimeActivation';
import { useStartupOverviewCommittedSelection } from '../../appEntry/StartupOverviewViewReceipts';
import type { OverviewReadContinuity } from '../../storage/overviewReadContinuity';
import type { OverviewMetricProjection } from './metricProjection';
import {
  overviewStepReadWindowCurrent,
  type OverviewStepReadPlan,
} from './overviewStepReadPlan';
import {
  settleDeferredStepDisplay,
  type DeferredStepAdmission,
} from './settleDeferredStepDisplay';

type SecureDatabase = typeof import('../../storage/secureDatabase');
declare const require: (path: '../../storage/secureDatabase') => SecureDatabase;

export type OverviewStepRequest = {
  readonly plan: OverviewStepReadPlan;
  readonly confirm?: OverviewReadContinuity;
  readonly revision: number;
};

type StepDisplay = OverviewMetricProjection | 'partial-empty';

type Result = {
  readonly request: OverviewStepRequest;
  readonly metric?: StepDisplay | null;
  readonly status: 'ready' | 'unavailable';
};

/** Slow Steps overlap work starts after the actual startup overlay relinquishes
 * the route. A settled exact owner is not queried merely for screen return.
 */
export function useDeferredOverviewSteps(
  request: OverviewStepRequest | undefined,
  selected: boolean,
  focused: boolean,
  currentRevision: { readonly current: number },
) {
  const runtimeActive = useAppRuntimeActive();
  const firstDisplay = useStartupOverviewCommittedSelection(
    !runtimeActive && selected && focused && request?.confirm !== undefined,
  );
  const active = runtimeActive || firstDisplay?.state === 'resolved';
  const route = useRef({ request, selected, focused, active });
  route.current = { request, selected, focused, active };
  const [foreground, setForeground] = useState(
    () => AppState.currentState === 'active',
  );
  const [result, setResult] = useState<Result>();
  const settled = request !== undefined && result?.request === request;
  const watching =
    !!request?.confirm && !settled && selected && focused && active;
  useEffect(() => {
    if (!watching) return;
    const appState = subscribeToAppStateChanges(state => {
      setForeground(state === 'active');
    });
    setForeground(AppState.currentState === 'active');
    return () => appState.remove();
  }, [watching]);
  useEffect(() => {
    if (!request || settled || !selected || !focused || !active || !foreground)
      return;
    const controller = new AbortController();
    const { signal } = controller;
    const current = () =>
      !signal.aborted &&
      AppState.currentState === 'active' &&
      route.current.request === request &&
      route.current.selected &&
      route.current.focused &&
      route.current.active &&
      request.revision === currentRevision.current &&
      overviewStepReadWindowCurrent(request.plan);
    const timer = setTimeout(async () => {
      if (!current()) return;
      const confirm = request.confirm;
      const reader = require('../../storage/secureDatabase')
        .readIsolatedOverview?.readDisplaySteps;
      if (!confirm || !reader) {
        setResult({ request, status: 'unavailable' });
        return;
      }
      const trace = beginColdOverviewSteps(request.plan);
      const transition = await settleDeferredStepDisplay<StepDisplay>({
        signal,
        current,
        initial: confirm,
        read: async () => {
          let admission: DeferredStepAdmission<StepDisplay> = {
            kind: 'unavailable',
          };
          trace?.mark('read', 'started');
          try {
            const outcome = await reader(
              request.plan,
              signal,
              (steps, proof) => {
                if (proof && current() && steps !== undefined)
                  admission = { kind: 'ready', steps, confirm: proof };
              },
            );
            trace?.mark(
              'read',
              outcome === 'published' ? 'completed' : outcome,
            );
            return outcome === 'published'
              ? admission
              : { kind: 'unavailable' };
          } catch (error) {
            trace?.mark('read', current() ? 'failed' : 'discarded');
            throw error;
          }
        },
        publish(metric) {
          trace?.published(
            metric && metric !== 'partial-empty' ? metric : undefined,
          );
          setResult({ request, metric, status: 'ready' });
        },
      });
      if (transition !== 'published')
        trace?.mark(
          'admission',
          transition === 'retired' ? 'discarded' : transition,
        );
      if (transition !== 'published' && current())
        setResult({ request, status: 'unavailable' });
    }, 0);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [
    request,
    settled,
    selected,
    focused,
    active,
    foreground,
    currentRevision,
  ]);
  if (!request || !selected) return undefined;
  if (!settled || !result) return { status: 'pending' as const };
  return {
    status: result.status,
    metric: result.metric,
  };
}
