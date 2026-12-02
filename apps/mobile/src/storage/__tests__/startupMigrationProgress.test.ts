import { createNativeProtectedDataWitness } from '../nativeProtectedData';
import {
  createStartupMigrationProgress,
  startStartupMigrationObservation,
  startupMigrationProgress,
} from '../startupMigrationProgress';

jest.mock('../nativeProtectedData');
afterEach(() => jest.resetAllMocks());

test('retiring a native migration owner clears the bar and cannot resurrect or clear a successor', () => {
  const progress = createStartupMigrationProgress();
  const states: boolean[] = [];
  const stop = progress.subscribe(() => states.push(progress.getSnapshot()));
  const first = progress.begin();
  expect(progress.getSnapshot()).toBe(false);
  first.report(true);
  first.retire();
  first.report(true);
  const second = progress.begin();
  second.report(true);
  first.report(false);
  first.retire();
  expect(progress.getSnapshot()).toBe(true);
  second.report(false);
  second.retire();
  stop();
  expect(states).toEqual([true, false, true, false]);
});

test('native protected-data loss permanently retires the exact in-flight splash owner', () => {
  let lose = () => {};
  const unsubscribe = jest.fn();
  const subscribeToLoss = jest.fn((listener: () => void) => {
    lose = listener;
    return unsubscribe;
  });
  jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
    isForeground: () => true,
    readAvailability: async () => true,
    confirmAvailable: async () => true,
    subscribeToLoss,
  });
  const observer = startStartupMigrationObservation();
  try {
    expect(subscribeToLoss).toHaveBeenCalledWith(expect.any(Function), false);
    observer.report(true);
    expect(startupMigrationProgress.getSnapshot()).toBe(true);
    lose();
    expect(startupMigrationProgress.getSnapshot()).toBe(false);
    observer.report(true);
    expect(startupMigrationProgress.getSnapshot()).toBe(false);
  } finally {
    observer.retire();
  }
  expect(unsubscribe).toHaveBeenCalledTimes(1);
});
