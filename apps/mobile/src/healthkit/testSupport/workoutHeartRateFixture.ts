import { AppState } from 'react-native';
import { mockNativeModulePerTest } from '../../../test-support/installNativeModule';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import { healthKitSample } from '../commonObservations/testSupport';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../commonObservations/mapper';

export const workoutId = 'B09CB262-D06E-485C-A600-BEEA45828A97';
export const check = '운동에 연결된 심박수 확인';
export const summary =
  '운동 시간 안의 연결 심박수: 평균 81 BPM, 범위 61–122 BPM';
const installHealthKit = mockNativeModulePerTest('HealthKitModule');
export const protectedDataAvailable = jest.fn<Promise<boolean>, []>();
let scene: ReturnType<typeof installOverviewNativeSceneFixture>;
const originalPhase = AppState.currentState;
export const associated = {
  status: 'available',
  minimum: 61.99,
  mean: 81.99,
  maximum: 122.99,
};
export function fixture() {
  const sample = healthKitSample('workouts', { id: workoutId });
  const mapped = mapCommonObservationSample('workouts', sample);
  if (mapped.status !== 'mapped')
    throw new Error('Expected a synthetic workout');
  return toCommonObservationRecord(
    mapped.observation,
    '2026-10-04T12:00:00.000Z',
  );
}
export function bridge(result: unknown = associated) {
  const queryWorkoutHeartRate = jest.fn(async (_id: string) => result);
  const requestReadAuthorizations = jest.fn();
  const querySamples = jest.fn();
  installHealthKit({
    queryWorkoutHeartRate,
    requestReadAuthorizations,
    querySamples,
  });
  return { queryWorkoutHeartRate, requestReadAuthorizations, querySamples };
}

beforeEach(() => {
  AppState.currentState = 'active';
  protectedDataAvailable.mockReset().mockResolvedValue(true);
  scene = installOverviewNativeSceneFixture({ protectedDataAvailable });
});
afterEach(() => {
  scene.restore();
  AppState.currentState = originalPhase;
});
