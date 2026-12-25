import { installNativeModule } from '../../../../test-support/installNativeModule';
import { mockDirectPhotoAppState } from '../../../ragConversation/testSupport/mockDirectPhotoAppState';
import { resultFor } from '../../../routes/overview/testSupport/overviewWorkoutCardHarness';
import { installOverviewMetricBridges } from './overviewMetricBridges';

/** A synthetic iPhone that the person leaves and locks. Like the native module,
 * it names no protected data generation while locked and a new one after. */
export function viewAnswerDevice() {
  const app = mockDirectPhotoAppState();
  let locked = false;
  let locks = 0;
  const restoreBridges = installOverviewMetricBridges(() =>
    locked ? null : `00000000-0000-4000-8000-00000000000${locks}`,
  );
  const restoreHealthKit = installNativeModule('HealthKitModule', {
    // The reply repeats the request, which names the exact workouts it read.
    queryWorkoutPeriodHeartRate: async (
      request: Parameters<typeof resultFor>[0],
    ) => resultFor(request),
    cancelWorkoutPeriodHeartRate() {},
  });
  const leave = () => {
    app.phase('inactive');
    app.phase('background');
  };
  const comeBack = () => app.phase('active');
  return {
    leave,
    comeBack,
    lock() {
      leave();
      locked = true;
      locks += 1;
    },
    unlock() {
      locked = false;
      comeBack();
    },
    restore() {
      restoreHealthKit();
      restoreBridges();
      app.restore();
    },
  };
}
