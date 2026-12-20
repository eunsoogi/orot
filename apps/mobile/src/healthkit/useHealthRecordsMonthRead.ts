import type {
  HealthObservationMonthChart,
  HealthObservationMonthWindow,
} from '@orot/storage';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  executeHealthMetricRead,
  externalHealthMetricReadBudget,
} from './executeHealthMetricRead';
import {
  createHealthMetricProtectionContinuity,
  createHealthMetricReadOwner,
  type HealthMetricReadState,
  isRetryableHealthMetricRead,
  refreshHealthMetricRead,
  retireHealthMetricOnProtectionLoss,
  retireHealthMetricRetry,
  settleHealthMetricRefresh,
  healthMetricRetryAfterTransport,
} from './healthMetricReadOwner';
import {
  healthMetricSourceScope,
  observeHealthMetricSources,
  recordsChartImportScope,
} from './observeHealthMetricSources';
import {
  bindHealthMonthChartDrain,
  closedHealthMonthChartProtection,
  type HealthMonthChartDrain,
  type HealthMonthChartLoader,
  type OwnedHealthMonthChart,
  useOwnedHealthMonthChartKey,
} from './ownedHealthMonthChart';
type State = HealthMetricReadState<HealthObservationMonthChart>;
type Display = { key: object; state: State; lease?: OwnedHealthMonthChart };
/** Bind one source/date owner and time only confirmed local SQL. */
export function useHealthRecordsMonthRead(
  metric: Parameters<HealthMonthChartLoader>[0],
  load: HealthMonthChartLoader,
  window: HealthObservationMonthWindow,
  refreshRevision: number,
) {
  const key = useOwnedHealthMonthChartKey(metric, load, window);
  const [result, setResult] = useState<Display>();
  const displayed = useRef(result);
  const locked = useRef(false);
  const scopedDrain = useRef<HealthMonthChartDrain>(undefined);
  useLayoutEffect(() => {
    displayed.current = result;
  }, [result]);
  useEffect(() => {
    const [category, fromInclusive, toInclusive, acquire] = key;
    const scope = { fromInclusive, toInclusive };
    const commits = recordsChartImportScope(category, scope);
    const owner = createHealthMetricReadOwner();
    let generation = 0;
    const updateChart =
      (change: (state: State) => State) => (prior: Display | undefined) =>
        prior?.key === key ? { ...prior, state: change(prior.state) } : prior;
    async function run(stamp: number, expected?: OwnedHealthMonthChart) {
      const commitOwner = commits.take();
      const active = () =>
        stamp === generation &&
        load.openOwnedRead === acquire &&
        commits.mayDispatch(commitOwner);
      if (!active()) return;
      const visible = () => active() && AppState.currentState === 'active';
      const { controller, current } = owner.begin(active);
      let scoped = expected;
      let expired = false;
      let retained = false;
      let draining: Promise<unknown> | undefined;
      const publish = (next: State) => {
        if (!active()) return;
        setResult(previous => {
          if (!active()) return previous;
          const same =
            retained &&
            previous?.key === key &&
            (scoped
              ? previous.lease?.identity === scoped.identity &&
                previous.lease?.current() === true &&
                scoped.current()
              : !acquire && !previous.lease);
          return {
            key,
            lease: scoped,
            state: same
              ? settleHealthMetricRefresh(previous.state, next, true)
              : next,
          };
        });
      };
      const unavailable = (retryable = false) => {
        if (!active()) return;
        let retry: (() => void) | undefined;
        if (!expected && retryable && scoped?.current() && draining) {
          const lease = scoped;
          retry = healthMetricRetryAfterTransport(
            draining,
            () => active() && lease.current(),
            visible,
            () => setResult(updateChart(retireHealthMetricRetry)),
            () => run(stamp, lease),
          );
        }
        publish({ status: 'unavailable', retry });
      };
      try {
        const data = await executeHealthMetricRead(
          controller,
          async admitted => {
            if (!scoped && acquire) {
              const acquired = await acquire.call(
                load,
                category,
                scope,
                current,
              );
              if (!current()) return;
              if (acquired === closedHealthMonthChartProtection) {
                if (commitOwner) return unavailable();
                const shown = displayed.current;
                continuity.admissionClosed(
                  shown?.key === key ? shown.state : undefined,
                );
                const retire = updateChart(retireHealthMetricOnProtectionLoss);
                setResult(prior => (active() ? retire(prior) : prior));
                return;
              }
              if (acquired === undefined) return unavailable();
              scoped = acquired ?? undefined;
            }
            const lease = scoped;
            if (!commits.bindRepository(lease?.identity, commitOwner)) return;
            const accepted = () =>
              current() &&
              (!expected || visible()) &&
              (!lease || lease.current());
            if (!accepted()) return;
            if (expected && !(await expected.confirm(accepted))) {
              if (current()) unavailable();
              return;
            }
            if (!accepted()) return;
            const prior = displayed.current;
            retained = !acquire && prior?.key === key && !prior.lease;
            if (
              lease &&
              prior?.key === key &&
              prior.lease?.identity === lease.identity
            )
              retained =
                prior.lease === expected ||
                (await prior.lease.confirm(accepted));
            if (!accepted()) return;
            setResult(previous =>
              previous?.key === key
                ? {
                    key,
                    lease,
                    state: retained
                      ? refreshHealthMetricRead(previous.state)
                      : { status: 'reading' },
                  }
                : previous,
            );
            admitted(lease !== undefined);
            const pending = lease ? lease.read() : load(category, scope);
            draining = pending.then(
              () => {},
              () => {},
            );
            if (lease) continuity.observeTransport(draining, lease.current);
            const projection = await pending;
            if (!accepted()) return;
            if (lease && !(await lease.confirm(accepted))) {
              if (current()) unavailable();
              return;
            }
            return accepted() ? projection : undefined;
          },
          acquire || expected
            ? {
                ...externalHealthMetricReadBudget,
                onDeadline: () => {
                  expired = true;
                },
              }
            : undefined,
        );
        if (expired) return unavailable(draining !== undefined);
        if (data && current()) publish({ status: 'ready', value: data });
      } catch (reason) {
        if (current()) unavailable(isRetryableHealthMetricRead(reason));
      }
    }
    if (!acquire) locked.current = false;
    const continuity = createHealthMetricProtectionContinuity(
      locked,
      () => run(++generation),
      bindHealthMonthChartDrain(scopedDrain, key, load, refreshRevision),
    );
    const invalidate = (read = true) => {
      setResult(undefined);
      if (read) return continuity.request();
      continuity.cancelPending();
      owner.retire();
      generation++;
    };
    const stopProtection =
      acquire &&
      conversationExecutionNative()?.subscribe(event => {
        if (event.kind !== 'protectedData') return;
        if (!event.available && commits.discard()) continuity.cancelPending();
        const prior = displayed.current;
        if (
          !continuity.protectionChanged(
            event.available,
            prior?.key === key ? prior.state : undefined,
          )
        )
          return;
        generation++;
        owner.retire();
        setResult(updateChart(retireHealthMetricOnProtectionLoss));
      });
    continuity.request();
    const stopSource = observeHealthMetricSources({
      clear: invalidate,
      committed: () => commits.subscribe(continuity.request),
      affects: healthMetricSourceScope(category, scope),
      withdraw: commits.withdraw,
      discard: commits.discard,
      remove: invalidate,
    });
    return () => {
      generation++;
      continuity.dispose();
      owner.dispose();
      stopProtection?.();
      stopSource();
    };
  }, [load, key, refreshRevision]);
  return result?.key === key && result.lease?.current() !== false
    ? result.state
    : undefined;
}
