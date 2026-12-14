import { useLayoutEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { subscribeToAppStateChanges } from '../appEntry/appForeground';
import { t } from '../i18n';
import { formatHeartRateBpm } from '../i18n/heartRateDisplay';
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
  const actionRevision = useRef(0);
  const [renderedRevision, setRenderedRevision] = useState(0);
  const owner = useRef<
    | {
        recordId: string;
        workoutId: string;
        generation: number;
        reading: boolean;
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
      settled: { status: 'idle' },
      protection,
    };
    owner.current = lease;
    const stop = () => {
      lease.generation++;
      lease.reading = false;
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
      setState(lease.settled);
    };
    retireAction(); // A render from an earlier lease cannot act after rebinding.
    setState(lease.settled);
    let foreground = AppState.currentState === 'active';
    const visibility = subscribeToAppStateChanges(status => {
      // Retire captured taps and unfinished work, not a settled row.
      const next = status === 'active';
      if (foreground && !next) retireAction();
      foreground = next;
      if (foreground || !lease.reading) return;
      stop();
      setState(lease.settled);
    });
    const lost = protection?.subscribeToLoss(() => withdraw('idle'), false);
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
      lease.settled.status === 'retired' ||
      renderedRevision !== actionRevision.current ||
      AppState.currentState !== 'active'
    )
      return;
    lease.reading = true;
    const generation = ++lease.generation;
    const current = () =>
      owner.current === lease &&
      lease.generation === generation &&
      AppState.currentState === 'active';
    const publish = (value: State) => {
      if (!current()) return;
      lease.settled = value;
      setState(value);
    };
    setState({ status: 'reading' });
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
      if (lease.generation === generation) lease.reading = false;
    }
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
      {state.status === 'available' ? (
        <Text>
          {t('healthRecords.workoutHeartRate.summary', {
            minimum: formatHeartRateBpm(state.minimum, false),
            mean: formatHeartRateBpm(state.mean),
            maximum: formatHeartRateBpm(state.maximum),
          })}
        </Text>
      ) : state.status === 'reading' ? (
        <Text>{t('healthRecords.workoutHeartRate.reading')}</Text>
      ) : state.status === 'notAvailable' ? (
        <Text>{t('healthRecords.workoutHeartRate.notAvailable')}</Text>
      ) : state.status === 'failed' ? (
        <Text>{t('healthRecords.workoutHeartRate.failed')}</Text>
      ) : null}
    </View>
  );
}
