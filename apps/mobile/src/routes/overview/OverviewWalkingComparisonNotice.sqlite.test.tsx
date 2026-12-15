// Recent Changes must explain a missing Walking comparison whenever step
// records exist but cannot be compared, and stay silent when there are no
// step records. Synthetic HealthKit samples go through the product mapper into
// a file-backed SQLite database, then through the real display state.
import '../../../test-support/mocks/unfocusedNavigator';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { render, screen, waitFor, within } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { ensureHealthContextGeneration } from '../../healthEvidence/healthContext/generation';
import { healthKitSample } from '../../healthkit/commonObservations/testSupport';
import {
  mapCommonObservationSample,
  toCommonObservationRecord,
} from '../../healthkit/commonObservations/mapper';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { projectOverviewMetricSnapshot } from './metricLoader';
import { OverviewMetrics } from './OverviewMetrics';
import { projectOverviewDisplaySteps } from './overviewDisplaySteps';
import { useOverviewDisplayState } from './useOverviewDisplayState';
import { useOverviewMetrics } from './useOverviewMetrics';

// The mobile project has no Node type definitions; type only what is used.
const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as { join(...parts: string[]): string };

jest.mock('./useOverviewMetrics', () => ({ useOverviewMetrics: jest.fn() }));
jest.mock('../../storage/secureDatabase', () =>
  require('../../../test-support/secureDatabaseMock').overviewStepsMock(),
);
jest.mock('react-native-chart-kit/v2', () => ({
  ChartKitProvider: ({ children }: { children: React.ReactNode }) => children,
  LineChart: () => null,
  BarChart: () => null,
}));
jest.setTimeout(120_000);

const notice = '걸음수는 비교할 수 있는 기록이 충분하지 않아요.';
type Scenario = 'noSteps' | 'nightOnly' | 'nightWeek' | 'nightWeekWithPrior';

/** Night packets run 23:58 to 00:04 and cannot be assigned to one day. */
function stepsFor(scenario: Scenario, day: number) {
  if (scenario === 'nightOnly') return day === 3 ? 'night' : undefined;
  if (scenario === 'nightWeek') return day <= 7 ? 'night' : undefined;
  if (scenario === 'nightWeekWithPrior') return day <= 7 ? 'night' : 'noon';
  return undefined;
}

test.each([
  ['noSteps', 0],
  ['nightOnly', 1],
  ['nightWeek', 1],
  ['nightWeekWithPrior', 1],
] as const)(
  '%s omits %i ineligible step rows',
  async (scenario, _eligibleCount) => {
    const directory = mkdtempSync(join(tmpdir(), 'overview-walking-notice-'));
    const { database, close } = openSqliteTestDatabase(
      join(directory, 'overview.sqlite'),
    );
    const phase = AppState.currentState;
    (AppState as { currentState: typeof phase }).currentState = 'active';
    // Noon today keeps the night packets in the past at any run time, while
    // the app's own idea of "today" still matches the projected window.
    const now = new Date();
    now.setHours(12, 0, 0, 0);
    const at = (daysAgo: number, hour: number, minute: number) =>
      new Date(
        now.getFullYear(),
        now.getMonth(),
        now.getDate() - daysAgo,
        hour,
        minute,
      ).toISOString();
    let unmount: (() => unknown) | undefined;
    try {
      await prepareBorrowedDatabase(database);
      await ensureHealthContextGeneration(database);
      const repository = createRecordRepository(database);
      const put = async (
        feature: 'bodyMass' | 'steps',
        day: number,
        night: boolean,
      ) => {
        const result = mapCommonObservationSample(
          feature,
          healthKitSample(feature, {
            id: `${feature}-${day}`,
            startDate: at(day, night ? 23 : 12, night ? 58 : 0),
            endDate: at(day, night ? 24 : 12, night ? 4 : 5),
            sourceIdentifier: 'org.example.motion',
            sourceProductType: 'Watch0,1',
            value: feature === 'bodyMass' ? (day <= 7 ? 63 : 60) : 600,
          }),
        );
        if (result.status !== 'mapped') throw new Error('Sample not mapped');
        await repository.put(
          'health_observation',
          toCommonObservationRecord(result.observation, now.toISOString()),
        );
      };
      for (let day = 1; day <= 14; day++) {
        await put('bodyMass', day, false);
        const steps = stepsFor(scenario, day);
        if (steps) await put('steps', day, steps === 'night');
      }
      const chart = await projectOverviewMetricSnapshot(
        database,
        now,
        ['steps', 'bodyMass'],
        undefined,
        'overview-display',
      );
      const confirm = async () => true;
      jest
        .mocked(readIsolatedOverview.readDisplaySteps)
        .mockImplementation(async (plan, _signal, publish) => {
          publish(await projectOverviewDisplaySteps(database, plan), confirm);
          return 'published';
        });
      let status: string | undefined;
      jest.mocked(useOverviewMetrics).mockImplementation(function useDisplay() {
        const owner = useRef<AbortController | undefined>(undefined);
        const data = useOverviewDisplayState(owner, true);
        const { publishChart } = data;
        useEffect(() => {
          publishChart(
            { selection: ['steps', 'bodyMass'], chart } as never,
            0,
            confirm,
          );
        }, [publishChart]);
        status = data.stepsStatus;
        return { ...data, retry: () => undefined } as never;
      });
      unmount = (await render(<OverviewMetrics />)).unmount;
      await waitFor(
        () => expect(['partial-empty', 'ready']).toContain(status),
        {
          timeout: 60_000,
        },
      );
      const section = within(
        screen.getByTestId('overview-recent-changes-section'),
      );
      expect(
        section.getByTestId('overview-recent-change-bodyMass'),
      ).toBeTruthy();
      expect(section.queryByTestId('overview-recent-change-steps')).toBeNull();
      expect(section.queryAllByText(notice)).toHaveLength(0);
      expect(
        section.queryByText('비교할 기록이 쌓이면 달라진 점을 알려드려요.'),
      ).toBeNull();
    } finally {
      await unmount?.();
      (AppState as { currentState: typeof phase }).currentState = phase;
      close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
