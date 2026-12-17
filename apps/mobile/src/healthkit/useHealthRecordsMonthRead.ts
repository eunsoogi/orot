import type {
  HealthObservationMonthChart,
  HealthObservationMonthWindow,
} from '@orot/storage';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../ragConversation/conversationExecutionNative';
import {
  executeHealthMetricRead,
  externalHealthMetricReadBudget,
} from './executeHealthMetricRead';
import {
  createHealthMetricReadOwner,
  type HealthMetricReadState,
  isRetryableHealthMetricRead,
  refreshHealthMetricRead,
  retireHealthMetricRead,
  retireHealthMetricRetry,
  settleHealthMetricRefresh,
  singleHealthMetricRetry,
} from './healthMetricReadOwner';
import {
  canAffectHealthMetric,
  observeHealthMetricSources,
} from './observeHealthMetricSources';
import type {
  HealthMonthChartLoader,
  OwnedHealthMonthChart,
} from './ownedHealthMonthChart';

type State = HealthMetricReadState<HealthObservationMonthChart>;
type Category = Parameters<HealthMonthChartLoader>[0];
type Display = { key: object; state: State; lease?: OwnedHealthMonthChart };

/** Keep one source/date owner; only certified local waits are deadline eligible. */
export function useHealthRecordsMonthRead(
  category: Category,
  load: HealthMonthChartLoader,
  window: HealthObservationMonthWindow,
  refreshRevision: number,
) {
  const { fromInclusive, toInclusive } = window;
  // The injected path owns its callback, never a protected repository.
  const acquire = load.openOwnedRead;
  const unowned = acquire ? undefined : load;
  const key = useMemo(
    () => ({ category, fromInclusive, toInclusive, acquire, unowned }),
    [category, fromInclusive, toInclusive, acquire, unowned],
  );
  const [result, setResult] = useState<Display>();
  const displayed = useRef<Display>(undefined);
  useLayoutEffect(() => {
    displayed.current = result;
  }, [result]);
  useEffect(() => {
    const { category, fromInclusive, toInclusive, acquire } = key;
    const scope = { fromInclusive, toInclusive };
    const owner = createHealthMetricReadOwner();
    let generation = 0;
    async function run(stamp: number, expected?: OwnedHealthMonthChart) {
      const active = () =>
        stamp === generation && load.openOwnedRead === acquire;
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
          const prior = draining;
          const offer = singleHealthMetricRetry(
            () => active() && lease.current(),
            visible,
            async () => {
              setResult(previous =>
                previous?.key === key
                  ? {
                      ...previous,
                      state: retireHealthMetricRetry(previous.state),
                    }
                  : previous,
              );
              // The already issued SQL cannot be interrupted safely. Never
              // put a duplicate query in the native queue while it still runs.
              await prior;
              if (!visible() || !lease.current()) return;
              await run(stamp, lease);
            },
          );
          retry = () => {
            offer.run()?.catch(() => {});
          };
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
              if (acquired === undefined) {
                unavailable();
                return;
              }
              scoped = acquired ?? undefined;
            }
            const lease = scoped;
            const accepted = () =>
              current() &&
              (!expected || visible()) &&
              (!lease || lease.current());
            if (!accepted()) return;
            // Retry's fresh protection proof is part of bounded setup. A
            // late proof after retirement cannot admit a second query.
            if (expected && !(await expected.confirm(accepted))) {
              if (current()) unavailable();
              return;
            }
            if (!accepted()) return;
            const prior = displayed.current;
            retained = !acquire && prior?.key === key && !prior.lease;
            // A reused month and loader are not proof that the old database is
            // still authorized. Reprove its sticky epoch before retaining paint.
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
        if (data !== undefined && current())
          publish({ status: 'ready', value: data });
      } catch (reason) {
        if (current()) unavailable(isRetryableHealthMetricRead(reason));
      }
    }
    const reload = () => {
      run(++generation).catch(() => {});
    };
    const invalidate = () => {
      setResult(undefined);
      reload();
    };
    const stopProtection =
      acquire &&
      conversationExecutionNative()?.subscribe(event => {
        // Background and App Switcher are not a loss of database authority.
        if (event.kind !== 'protectedData' || event.available) return;
        generation++;
        owner.retire();
        setResult(previous => {
          if (previous?.key !== key) return previous;
          const settled = retireHealthMetricRetry(previous.state);
          return {
            ...previous,
            state:
              settled.status === 'refreshing' || settled.status === 'reading'
                ? retireHealthMetricRead(settled, true)
                : settled,
          };
        });
      });
    reload();
    const stopSource = observeHealthMetricSources({
      clear: invalidate,
      remove: ids => {
        if (canAffectHealthMetric(ids, category)) invalidate();
      },
    });
    return () => {
      generation++;
      owner.dispose();
      stopProtection?.();
      stopSource();
    };
  }, [load, key, refreshRevision]);
  return result?.key === key && result.lease?.current() !== false
    ? result.state
    : undefined;
}
