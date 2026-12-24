import '../../../test-support/mocks/conversationExecution';
import { act, renderHook } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import type { AppointmentRepository, SqlDatabase } from '@orot/storage';
import * as today from '../../aiFeatures/integration/dailyReportTodayIdentity';
import type { DailyRecordPresence } from '../../aiFeatures/integration/dailyReportOverviewEligibility';
import { withAppointmentChangeEvents } from '../../appointments/appointmentChangeEvents';
import { notifyExplicitHealthDataRefresh } from '../../healthkit/explicitHealthDataRefresh';
import {
  bindRecordsObservationImportOwner,
  captureRecordsObservationCommit,
} from '../../healthkit/recordsObservationCommits';
import { publishHealthKitSyncProgress } from '../../healthkit/syncProgress';
import {
  notifyRecentSourceSaved,
  notifyTranscriptSaved,
} from '../../storage/recentSourceEvents';
import { reportObservation } from '../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import { installReportProtection } from './testSupport/summaryProtection';
import { useOverviewDailyEligibility } from './useOverviewDailyEligibility';

const firstDay = createDailyReportIdentity('2035-01-01', 'Asia/Seoul');
const nextDay = createDailyReportIdentity('2035-01-02', 'Asia/Seoul');

const settledDoses = (outcome: 'complete' | 'noChange') =>
  publishHealthKitSyncProgress({
    type: 'featureSettled',
    feature: 'medications',
    outcome,
  });

/** One committed automatic import page, without any Settings operation. */
function commitObservation() {
  const repository = {};
  bindRecordsObservationImportOwner(repository, {} as SqlDatabase, () => true);
  const commit = captureRecordsObservationCommit(repository, 'steps')!;
  commit.record(reportObservation);
  commit.publish();
}

const changeAppointment = () =>
  withAppointmentChangeEvents({
    cancel: async () => ({}),
  } as unknown as AppointmentRepository).cancel('synthetic-visit');

function setup() {
  const original = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const native = installReportProtection();
  const clock = jest.spyOn(today, 'todayIdentity').mockReturnValue(firstDay);
  const answers: Array<(value: DailyRecordPresence | undefined) => void> = [];
  const check = jest.fn(
    (_identity: unknown, _signal: AbortSignal) =>
      new Promise<DailyRecordPresence | undefined>(resolve => {
        answers.push(resolve);
      }),
  );
  const read = { status: 'empty' as const, presentationOwner: () => true };
  return {
    clock,
    check,
    mount: () => renderHook(() => useOverviewDailyEligibility(read, check)),
    answer: (value: DailyRecordPresence | undefined) =>
      act(async () => answers.at(-1)!(value)),
    move: (phase: 'active' | 'background') =>
      act(async () => {
        native.phase(phase);
        app.move(phase);
      }),
    restore() {
      app.restore();
      clock.mockRestore();
      AppState.currentState = original;
    },
  };
}

test.each([
  ['a document or a recording', notifyRecentSourceSaved],
  ['a transcript', notifyTranscriptSaved],
  ['an automatic HealthKit page', commitObservation],
  ['an imported dose', () => settledDoses('complete')],
  ['an explicit health refresh', notifyExplicitHealthDataRefresh],
])('%s ends the wait for the first record of the day', async (_name, save) => {
  const f = setup();
  try {
    const { result } = await f.mount();
    await f.answer('other-day');
    expect(result.current.records).toBe('other-day');
    await act(async () => save());
    expect(f.check).toHaveBeenCalledTimes(2);
    // The shown answer stays while the new one is read.
    expect(result.current.records).toBe('other-day');
    await f.answer('today');
    expect(result.current.records).toBe('today');
  } finally {
    f.restore();
  }
});

test.each([
  ['an appointment change', changeAppointment],
  ['an edited exam date', async () => notifyRecentSourceSaved()],
])(
  '%s is checked, also during a check, and can end a day with records',
  async (_name, change) => {
    const f = setup();
    try {
      const { result } = await f.mount();
      // The running check may have read the day before this write.
      await act(async () => {
        await change();
      });
      await f.answer('today');
      expect(f.check).toHaveBeenCalledTimes(2);
      await f.answer('today');
      expect(result.current.records).toBe('today');
      await act(async () => {
        await change();
      });
      expect(f.check).toHaveBeenCalledTimes(3);
      await f.answer('other-day');
      expect(result.current.records).toBe('other-day');
    } finally {
      f.restore();
    }
  },
);

test('added records never recheck a day that has some, until the day changes', async () => {
  const f = setup();
  try {
    const { result } = await f.mount();
    await f.answer('today');
    await act(async () => {
      commitObservation();
      notifyTranscriptSaved();
      settledDoses('complete');
    });
    expect(f.check).toHaveBeenCalledTimes(1);
    f.clock.mockReturnValue(nextDay);
    await act(async () => commitObservation());
    expect(f.check).toHaveBeenCalledTimes(2);
    expect(f.check.mock.calls[1]![0]).toBe(nextDay);
    expect(result.current.records).toBeUndefined();
  } finally {
    f.restore();
  }
});

test('a record saved during the check is asked about again before the wait is shown', async () => {
  const f = setup();
  try {
    const { result } = await f.mount();
    await act(async () => {
      commitObservation();
      commitObservation();
      settledDoses('noChange');
    });
    expect(f.check).toHaveBeenCalledTimes(1);
    await f.answer('other-day');
    expect(result.current.records).toBeUndefined();
    expect(f.check).toHaveBeenCalledTimes(2);
    await f.answer('today');
    expect(result.current.records).toBe('today');
  } finally {
    f.restore();
  }
});

test('leaving the app resumes only an unfinished check and keeps a shown answer', async () => {
  const f = setup();
  try {
    const { result } = await f.mount();
    await f.move('background');
    expect(f.check.mock.calls[0]![1].aborted).toBe(true);
    await f.move('active');
    expect(f.check).toHaveBeenCalledTimes(2);
    await f.answer('other-day');
    await f.move('background');
    expect(result.current.records).toBe('other-day');
    // A record saved while away waits for the return; the text stays.
    await act(async () => commitObservation());
    expect(f.check).toHaveBeenCalledTimes(2);
    expect(result.current.records).toBe('other-day');
    await f.move('active');
    expect(f.check).toHaveBeenCalledTimes(3);
    await f.answer('today');
    expect(result.current.records).toBe('today');
  } finally {
    f.restore();
  }
});
