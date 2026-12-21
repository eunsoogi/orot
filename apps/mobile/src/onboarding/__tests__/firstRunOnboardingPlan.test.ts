import type { CalendarAccessState } from '../../calendar/types';
import type { HealthKitAutoSyncFeature } from '../../healthkit/autoSyncCheckpoint';
import type { CalendarSyncOnboardingMark } from '../calendarSyncOnboardingMark';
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
  calendarMark = null,
  calendarAccess = 'notDetermined',
  selection = [],
  supported = all,
}: {
  available?: boolean | Error;
  mark?: RecordSyncOnboardingMark | null | Error;
  calendarMark?: CalendarSyncOnboardingMark | null | Error;
  calendarAccess?: CalendarAccessState | null | Error;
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
    readCalendarMark: jest.fn(() => settle(calendarMark)),
    writeCalendarMark: jest.fn(async (_mark: CalendarSyncOnboardingMark) => {}),
    readCalendarAccess: jest.fn(() => settle(calendarAccess)),
    readSelection: jest.fn(() => settle(selection)),
    configure: jest.fn(),
    retryHealthKitSync: jest.fn(),
    requestCalendarAccessAndSync: jest.fn(),
    syncCalendarOnly: jest.fn(),
    getHealthKitProgress: jest.fn(),
    subscribeHealthKitProgress: jest.fn(),
  } satisfies RecordSyncOnboardingPort;
}

describe('a new install', () => {
  test('shows Welcome, Assistant and combined Record Sync when HealthKit and Calendar are available', async () => {
    const p = port();
    expect(await planNewUserOnboarding(p)).toEqual({
      steps: ['welcome', 'assistant', 'recordSync'],
      initialSelection: all,
      recordSyncVariant: 'combined',
    });
    expect(p.readMark).not.toHaveBeenCalled();
    expect(p.writeMark).not.toHaveBeenCalled();
    expect(p.writeCalendarMark).not.toHaveBeenCalled();
  });

  test('shows Calendar-only Record Sync when HealthKit is unavailable and Calendar is undetermined', async () => {
    const p = port({ available: false, calendarAccess: 'notDetermined' });
    expect(await planNewUserOnboarding(p)).toEqual({
      steps: ['welcome', 'assistant', 'recordSync'],
      initialSelection: [],
      recordSyncVariant: 'calendarOnly',
    });
  });

  test('shows Health-only Record Sync when Calendar access is already decided', async () => {
    const p = port({ calendarAccess: 'denied' });
    expect(await planNewUserOnboarding(p)).toEqual({
      steps: ['welcome', 'assistant', 'recordSync'],
      initialSelection: all,
      recordSyncVariant: 'healthOnly',
    });
    expect(p.writeCalendarMark.mock.calls).toEqual([['completed']]);
  });

  test.each([
    ['reports unavailable', false],
    ['fails', new Error('availability')],
  ] as const)(
    'skips Record Sync when HealthKit %s and Calendar is already decided',
    async (_name, available) => {
      const p = port({ available, calendarAccess: 'denied' });
      expect((await planNewUserOnboarding(p)).steps).toEqual([
        'welcome',
        'assistant',
      ]);
    },
  );
});

describe('an existing user with a saved assistant appearance', () => {
  test('sees nothing once both completion marks exist', async () => {
    const p = port({ mark: 'completed', calendarMark: 'completed' });
    expect((await planExistingUserOnboarding(p)).steps).toEqual([]);
    expect(p.isHealthDataAvailable).not.toHaveBeenCalled();
    expect(p.writeMark).not.toHaveBeenCalled();
    expect(p.writeCalendarMark).not.toHaveBeenCalled();
  });

  test('who completed HealthKit onboarding sees Calendar-only once when Calendar is undetermined', async () => {
    const p = port({ mark: 'completed', calendarAccess: 'notDetermined' });
    expect(await planExistingUserOnboarding(p)).toEqual({
      steps: ['recordSync'],
      initialSelection: [],
      recordSyncVariant: 'calendarOnly',
    });
  });

  test('who completed HealthKit onboarding sees nothing when Calendar is already decided', async () => {
    const p = port({ mark: 'completed', calendarAccess: 'fullAccess' });
    expect((await planExistingUserOnboarding(p)).steps).toEqual([]);
    expect(p.writeCalendarMark.mock.calls).toEqual([['completed']]);
  });

  test('with HealthKit automatic sync turned on is marked complete and sees Calendar-only if undetermined', async () => {
    const p = port({ selection: ['steps'], calendarAccess: 'notDetermined' });
    expect(await planExistingUserOnboarding(p)).toEqual({
      steps: ['recordSync'],
      initialSelection: [],
      recordSyncVariant: 'calendarOnly',
    });
    expect(p.writeMark.mock.calls).toEqual([['completed']]);
  });

  test('with HealthKit opt-in and Calendar already decided sees no onboarding', async () => {
    const p = port({ selection: ['steps'], calendarAccess: 'denied' });
    expect((await planExistingUserOnboarding(p)).steps).toEqual([]);
    expect(p.writeMark.mock.calls).toEqual([['completed']]);
    expect(p.writeCalendarMark.mock.calls).toEqual([['completed']]);
  });

  test('with every category off and Calendar undetermined sees combined Record Sync alone', async () => {
    const p = port();
    expect(await planExistingUserOnboarding(p)).toEqual({
      steps: ['recordSync'],
      initialSelection: all,
      recordSyncVariant: 'combined',
    });
  });

  test('with every category off and Calendar decided sees Health-only Record Sync alone', async () => {
    const p = port({ calendarAccess: 'restricted' });
    expect(await planExistingUserOnboarding(p)).toEqual({
      steps: ['recordSync'],
      initialSelection: all,
      recordSyncVariant: 'healthOnly',
    });
    expect(p.writeCalendarMark.mock.calls).toEqual([['completed']]);
  });

  test('closed during the iOS access sheet sees Record Sync again with the saved choice', async () => {
    const p = port({
      mark: 'pending',
      selection: ['sleep', 'steps'],
      calendarMark: 'completed',
    });
    expect(await planExistingUserOnboarding(p)).toEqual({
      steps: ['recordSync'],
      initialSelection: ['sleep', 'steps'],
      recordSyncVariant: 'healthOnly',
    });
  });

  test.each([
    [
      'Health app records are unavailable and Calendar decided',
      { available: false, calendarMark: 'completed' as const },
    ],
    [
      'marks cannot be read',
      { mark: new Error('read'), calendarMark: new Error('read') },
    ],
    [
      'the selection cannot be read and Calendar completed',
      { selection: new Error('read'), calendarMark: 'completed' as const },
    ],
  ] as const)('enters the app without writing when %s', async (_name, o) => {
    const p = port(o);
    expect((await planExistingUserOnboarding(p)).steps).toEqual([]);
    expect(p.writeMark).not.toHaveBeenCalled();
  });

  test('hides categories this device cannot request', async () => {
    const supported = all.filter(feature => feature !== 'medications');
    const p = port({
      mark: 'pending',
      selection: ['medications'],
      calendarMark: 'completed',
      supported,
    });
    expect((await planExistingUserOnboarding(p)).initialSelection).toEqual(
      supported,
    );
  });
});
