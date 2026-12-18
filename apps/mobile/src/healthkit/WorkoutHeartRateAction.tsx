import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { t } from '../i18n';
import { formatHealthHeartRateReading } from '../i18n/healthMeasurementDisplay';
import { AppButton } from '../layout/AppButton';
import { AppText as Text } from '../layout/AppText';
import { createNativeProtectedDataWitness } from '../storage/nativeProtectedData';
import { subscribeExplicitHealthDataRefresh } from './explicitHealthDataRefresh';
import {
  subscribeLocalDataClear,
  subscribeLocalSourceDeletion,
} from '../storage/localDataClearEvents';
import {
  readWorkoutHeartRate,
  type WorkoutHeartRate,
} from './workoutHeartRate';

type State =
  WorkoutHeartRate | { status: 'idle' | 'reading' | 'failed' | 'retired' };

/** An explicit tap reads a single workout into this row only, without storing
 * data or asking for permissions. Deletion and removal retire in-flight reads.
 */
export function WorkoutHeartRateAction({
  recordId,
  workoutId,
}: {
  readonly recordId: string;
  readonly workoutId: string;
}) {
  const [state, setState] = useState<State>({ status: 'idle' });
  const [result, setResult] =
    useState<Extract<WorkoutHeartRate, { status: 'available' }>>();
  const actionRevision = useRef(0);
  const [renderedRevision, setRenderedRevision] = useState(0);
  const owner = useRef<
    | {
        recordId: string;
        workoutId: string;
        generation: number;
        reading: boolean;
        locked: boolean;
        resume?: () => void;
        settled: State;
        protection: ReturnType<typeof createNativeProtectedDataWitness>;
      }
    | undefined
  >(undefined);

  useLayoutEffect(() => {
    const protection = createNativeProtectedDataWitness();
    const lease: NonNullable<typeof owner.current> = {
      recordId,
      workoutId,
      generation: 0,
      reading: false,
      locked: false,
      settled: { status: 'idle' },
      protection,
    };
    owner.current = lease;
    const stop = () => {
      lease.generation++;
      lease.reading = false;
      lease.resume = undefined;
    };
    const retireAction = () => {
      actionRevision.current++;
      setRenderedRevision(actionRevision.current);
    };
    const withdraw = (status: 'retired' | 'idle') => {
      if (lease.settled.status === 'retired') return;
      retireAction();
      stop();
      lease.settled = { status };
      setResult(undefined);
      setState(lease.settled);
    };
    retireAction(); // A render from an earlier lease cannot act after rebinding.
    setState(lease.settled);
    setResult(undefined);
    const pause = () => {
      retireAction();
      lease.generation++;
    };
    const wake = () => {
      if (!lease.locked && protection?.isForeground()) lease.resume?.();
    };
    const visibility = subscribeToAppStateChanges(status => {
      if (status === 'active') wake();
      else pause();
    });
    const lost = protection?.subscribeToLoss(
      () => {
        lease.locked = true;
        pause();
      },
      () => {
        lease.locked = false;
        wake();
      },
    );
    const healthChanged = subscribeExplicitHealthDataRefresh(() =>
      withdraw('idle'),
    );
    const clear = subscribeLocalDataClear(() => withdraw('retired'));
    const deleted = subscribeLocalSourceDeletion((_, ids) => {
      if (!ids || ids.has(recordId)) withdraw('retired');
    });
    return () => {
      stop();
      if (owner.current === lease) owner.current = undefined;
      visibility.remove();
      lost?.();
      healthChanged();
      clear();
      deleted();
    };
  }, [recordId, workoutId]);

  async function read() {
    const lease = owner.current;
    if (
      !lease ||
      lease.recordId !== recordId ||
      lease.workoutId !== workoutId ||
      lease.reading ||
      lease.locked ||
      lease.settled.status === 'retired' ||
      renderedRevision !== actionRevision.current ||
      AppState.currentState !== 'active'
    )
      return;
    lease.reading = true;
    setState({ status: 'reading' });
    async function attempt() {
      if (!lease || lease.locked || !lease.reading || owner.current !== lease)
        return;
      lease.resume = undefined;
      const generation = ++lease.generation;
      const current = () =>
        owner.current === lease &&
        lease.generation === generation &&
        AppState.currentState === 'active';
      const publish = (value: State) => {
        if (!current()) return;
        lease.settled = value;
        if (value.status === 'available') setResult(value);
        setState(value);
      };
      lease.resume = () => {
        if (lease.generation !== generation) attempt();
      };
      try {
        // Ask only on explicit activation. An unreadable native protection
        // witness cannot admit measurements, even if the workout still exists.
        const protection = lease.protection;
        if (!protection || !(await protection.confirmAvailable())) {
          publish({ status: 'notAvailable' });
          return;
        }
        if (!current()) return;
        const value = await readWorkoutHeartRate(workoutId);
        if (!current()) return;
        publish(
          (await protection.confirmAvailable())
            ? value
            : { status: 'notAvailable' },
        );
      } catch {
        publish({ status: 'failed' });
      } finally {
        if (lease.generation === generation) {
          lease.reading = false;
          lease.resume = undefined;
        }
      }
    }
    await attempt();
  }
  if (state.status === 'retired') return null;
  return (
    <View>
      <AppButton
        title={t('healthRecords.workoutHeartRate.check')}
        accessibilityHint={t('healthRecords.workoutHeartRate.scope')}
        disabled={state.status === 'reading'}
        onPress={() => {
          read();
        }}
        variant="secondary"
      />
      {result ? (
        <Text>
          {t('healthRecords.workoutHeartRate.summary', {
            minimum: formatHealthHeartRateReading(result.minimum, false),
            mean: formatHealthHeartRateReading(result.mean),
            maximum: formatHealthHeartRateReading(result.maximum),
          })}
        </Text>
      ) : null}
      {state.status === 'reading' && !result ? (
        <Text>{t('healthRecords.workoutHeartRate.reading')}</Text>
      ) : state.status === 'notAvailable' ? (
        <Text>{t('healthRecords.workoutHeartRate.notAvailable')}</Text>
      ) : state.status === 'failed' ? (
        <Text>{t('healthRecords.workoutHeartRate.failed')}</Text>
      ) : null}
    </View>
  );
}
