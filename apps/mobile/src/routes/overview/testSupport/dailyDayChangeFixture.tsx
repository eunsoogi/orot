import { act, render } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createDailyReportIdentity } from '@orot/domain';
import { readDailyOverviewEligibility } from '../../../aiFeatures/integration/dailyReportOverviewEligibility';
import { reportObservation } from '../../../aiFeatures/integration/testSupport/dailyReportFailureStageFixtures';
import * as civilTime from '../../../i18n/civilTime';
import { initializeMemoryOnlyTempStore } from '../../../storage/memoryOnlyTempStore';
import { guardedNativeDatabase } from '../../../storage/protectedReadEpoch';
import { DailySummaryEligibilityContext } from '../DailySummaryEligibilityContext';
import {
  useOverviewDailyReportArtifact,
  type OverviewDailyReportOwner,
} from '../useOverviewDailyReportArtifact';
import { dailyArtifactFixture } from './overviewDailyArtifactTestFixture';
import { captureOverviewAppState } from './overviewHeartForegroundFixture';
import { installReportProtection } from './summaryProtection';

export const dailyCard = 'overview-artifact-daily-report';
export const dailyCreate = `${dailyCard}-create`;
export const dailyConnect = `${dailyCard}-connect`;

/** Synthetic midnights. Neither daylight saving day has 24 hours, so a fixed
 * offset would place its midnight an hour away. */
export const midnights = [
  ['Asia/Seoul', '2035-01-01', '2035-01-01T15:00:00.000Z'],
  ['America/New_York', '2035-03-11', '2035-03-12T04:00:00.000Z'],
  ['America/New_York', '2035-11-04', '2035-11-05T05:00:00.000Z'],
] as const;

export const minutesFrom = (instant: string, minutes: number) =>
  new Date(Date.parse(instant) + minutes * 60_000).toISOString();

/** One synthetic heart rate row recorded and saved at the same instant. */
export const observationAt = (at: string) => ({
  ...reportObservation,
  id: `synthetic-day-change-${at}`,
  effectiveAt: at,
  recordedAt: at,
  ingestedAt: at,
});

function Card(props: OverviewDailyReportOwner) {
  return useOverviewDailyReportArtifact(props) ?? null;
}

/** The mounted Daily card over a real database, zone and movable clock. Only
 * `Date` is faked, so promises and SQLite settle as in the app. */
export async function dailyDayChangeFixture(input: {
  zone: string;
  day: string;
  now: string;
}) {
  jest.useFakeTimers({
    now: new Date(input.now),
    doNotFake: [
      'hrtime',
      'nextTick',
      'performance',
      'queueMicrotask',
      'requestAnimationFrame',
      'cancelAnimationFrame',
      'requestIdleCallback',
      'cancelIdleCallback',
      'setImmediate',
      'clearImmediate',
      'setInterval',
      'clearInterval',
      'setTimeout',
      'clearTimeout',
    ],
  });
  const zone = jest
    .spyOn(civilTime, 'deviceTimeZone')
    .mockReturnValue(input.zone);
  const fixture = await dailyArtifactFixture(
    ':memory:',
    createDailyReportIdentity(input.day, input.zone),
  );
  await fixture.repository.delete('health_observation', reportObservation.id);
  const database = guardedNativeDatabase(fixture.database);
  await initializeMemoryOnlyTempStore(database);
  const phase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const native = installReportProtection();
  const openOwner = jest.fn(async () => ({ database, current: () => true }));
  const check = jest.fn(
    (
      identity: Parameters<typeof readDailyOverviewEligibility>[0]['identity'],
      signal: AbortSignal,
    ) =>
      readDailyOverviewEligibility({
        identity,
        signal,
        now: new Date().toISOString(),
        openOwner,
      }),
  );
  const connect = jest.fn();
  const services = {
    ...fixture.services,
    overviewDailyEligibility: check,
  } as unknown as OverviewDailyReportOwner['services'];
  let active = true;
  const card = () => (
    <DailySummaryEligibilityContext.Provider
      value={{ onOpenHealthData: connect }}
    >
      <Card active={active} store={fixture.store} services={services} />
    </DailySummaryEligibilityContext.Provider>
  );
  let view: Awaited<ReturnType<typeof render>> | undefined;
  return {
    ...fixture,
    database,
    check,
    connect,
    openOwner,
    setClock: (now: string) => jest.setSystemTime(new Date(now)),
    async open() {
      view = await render(card());
    },
    /** The dashboard paints again for its own reasons while it stays open. */
    async repaint() {
      await view!.rerender(card());
    },
    async switchTab(current: boolean) {
      active = current;
      await view!.rerender(card());
    },
    async protect(available: boolean) {
      await act(async () => native.protect(available));
    },
    async move(next: 'active' | 'background') {
      await act(async () => {
        native.phase(next);
        app.move(next);
      });
    },
    async closeCard() {
      await view?.unmount();
      view = undefined;
    },
    async close() {
      await view?.unmount();
      app.restore();
      AppState.currentState = phase;
      zone.mockRestore();
      fixture.close();
      jest.useRealTimers();
    },
  };
}
