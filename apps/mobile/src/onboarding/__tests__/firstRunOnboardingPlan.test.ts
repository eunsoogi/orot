import type { HealthKitAutoSyncFeature } from '../../healthkit/autoSyncCheckpoint';
import {
  planExistingUserOnboarding,
  planNewUserOnboarding,
} from '../firstRunOnboardingPlan';
import {
  recordSyncOnboardingFeatures,
  type RecordSyncOnboardingPort,
} from '../recordSyncOnboardingPort';
import type { RecordSyncOnboardingMark } from '../recordSyncOnboardingMark';

const all = recordSyncOnboardingFeatures;

function port({
  available = true,
  mark = null,
  selection = [],
  supported = all,
}: {
  available?: boolean | Error;
  mark?: RecordSyncOnboardingMark | null | Error;
  selection?: HealthKitAutoSyncFeature[] | Error;
  supported?: readonly HealthKitAutoSyncFeature[];
} = {}) {
  const settle = <T>(value: T | Error) =>
    value instanceof Error ? Promise.reject(value) : Promise.resolve(value);
  return {
    isHealthDataAvailable: jest.fn(() => settle(available)),
    supportedFeatures: jest.fn(() => supported),
    readMark: jest.fn(() => settle(mark)),
    writeMark: jest.fn(async (_mark: RecordSyncOnboardingMark) => {}),
    readSelection: jest.fn(() => settle(selection)),
    configure: jest.fn(),
  } satisfies RecordSyncOnboardingPort;
}

describe('a new install', () => {
  test('shows Welcome, Assistant and Record Sync with every category selected', async () => {
    const p = port();
    expect(await planNewUserOnboarding(p)).toEqual({
      steps: ['welcome', 'assistant', 'recordSync'],
      initialSelection: all,
    });
    // A fresh database has no mark, so nothing is read or written here.
    expect(p.readMark).not.toHaveBeenCalled();
    expect(p.writeMark).not.toHaveBeenCalled();
  });

  test.each([
    ['reports unavailable', false],
    ['fails', new Error('availability')],
  ] as const)(
    'skips Record Sync when the availability check %s',
    async (_name, available) => {
      const p = port({ available });
      expect((await planNewUserOnboarding(p)).steps).toEqual([
        'welcome',
        'assistant',
      ]);
    },
  );
});

describe('an existing user with a saved assistant appearance', () => {
  test('sees nothing once the completion mark exists', async () => {
    const p = port({ mark: 'completed' });
    expect((await planExistingUserOnboarding(p)).steps).toEqual([]);
    expect(p.isHealthDataAvailable).not.toHaveBeenCalled();
    expect(p.writeMark).not.toHaveBeenCalled();
  });

  test('with automatic sync turned on is marked complete without a screen', async () => {
    const p = port({ selection: ['steps'] });
    expect((await planExistingUserOnboarding(p)).steps).toEqual([]);
    expect(p.writeMark.mock.calls).toEqual([['completed']]);
  });

  test('with every category off sees Record Sync alone, all selected', async () => {
    const p = port();
    expect(await planExistingUserOnboarding(p)).toEqual({
      steps: ['recordSync'],
      initialSelection: all,
    });
    expect(p.writeMark).not.toHaveBeenCalled();
  });

  test('closed during the iOS access sheet sees Record Sync again with the saved choice', async () => {
    const p = port({ mark: 'pending', selection: ['sleep', 'steps'] });
    expect(await planExistingUserOnboarding(p)).toEqual({
      steps: ['recordSync'],
      initialSelection: ['sleep', 'steps'],
    });
    expect(p.writeMark).not.toHaveBeenCalled();
  });

  test.each([
    ['Health app records are unavailable', { available: false }],
    ['the mark cannot be read', { mark: new Error('read') }],
    ['the selection cannot be read', { selection: new Error('read') }],
  ] as const)('enters the app without writing when %s', async (_name, o) => {
    const p = port(o);
    expect((await planExistingUserOnboarding(p)).steps).toEqual([]);
    expect(p.writeMark).not.toHaveBeenCalled();
  });

  test('hides categories this device cannot request', async () => {
    const supported = all.filter(feature => feature !== 'medications');
    const p = port({ mark: 'pending', selection: ['medications'], supported });
    expect((await planExistingUserOnboarding(p)).initialSelection).toEqual(
      supported,
    );
  });
});
