import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { resultFor, setup } from './testSupport/overviewWorkoutCardHarness';

const { mkdtempSync, rmSync } = require('node:fs') as {
  mkdtempSync(prefix: string): string;
  rmSync(path: string, options: { recursive: boolean; force: boolean }): void;
};
const { tmpdir } = require('node:os') as { tmpdir(): string };
const { join } = require('node:path') as {
  join(...parts: string[]): string;
};

jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: jest.fn(() => true),
}));
jest.mock('../../storage/secureDatabase', () => ({
  readIsolatedOverview: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test.each([
  ['changed', false],
  ['unreadable', false],
  ['probe-rejected', false],
  ['changed', true],
  ['unreadable', true],
  ['probe-rejected', true],
] as const)(
  'a real second-writer change requires a positively known foreground version (%s, canonical facade %s)',
  async (outcome, canonicalFacade) => {
    const directory = mkdtempSync(join(tmpdir(), 'workout-external-version-'));
    const file = join(directory, 'fixture.sqlite');
    const connection = openSqliteTestDatabase(file);
    const execute = connection.database.execute.bind(connection.database);
    const lane = await setup(connection, canonicalFacade);
    const sibling = openSqliteTestDatabase(file);
    const before = AppState.currentState;
    AppState.currentState = 'active';
    jest
      .mocked(readIsolatedOverview)
      .mockImplementation(async (_now, _signal, publish) => {
        publish({
          selection: ['heartRate'],
          chart: { metrics: {}, quantityTruncated: false },
        });
        return 'published';
      });
    try {
      const view = await render(<OverviewMetrics />);
      try {
        expect(await screen.findByText('120 BPM')).toBeVisible();
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        const oldVersion = (
          await connection.database.execute('PRAGMA data_version')
        ).rows[0]?.data_version;
        lane.queryWorkoutPeriodHeartRate.mockImplementationOnce(
          async query => ({
            ...resultFor(query),
            membershipRevision: 'v1:' + '1'.repeat(64),
            mean: 125,
          }),
        );
        await act(async () => {
          lane.transition('inactive');
          // Real committed unrelated metadata; no synthetic source-commit notification.
          await sibling.database.execute(
            'CREATE TABLE fixture_unrelated(value INTEGER)',
          );
          expect(
            (await connection.database.execute('PRAGMA data_version')).rows[0]
              ?.data_version,
          ).not.toBe(oldVersion);
          if (outcome === 'unreadable') {
            lane.statements.mockImplementation((query, parameters) =>
              query === 'PRAGMA data_version'
                ? Promise.resolve({ rows: [] })
                : execute(query, parameters),
            );
          }
          if (outcome === 'probe-rejected')
            jest
              .spyOn(conversationExecutionNative()!, 'protectedDataAvailable')
              .mockRejectedValueOnce(
                new Error('Synthetic bridge interruption'),
              );
          lane.transition('active');
        });
        if (outcome === 'probe-rejected') {
          expect(screen.getByText('120 BPM')).toBeVisible();
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
          await act(async () => lane.transition('background'));
          await act(async () => lane.transition('active'));
        }
        if (outcome !== 'unreadable') {
          await waitFor(() =>
            expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(2),
          );
          expect(await screen.findByText('125 BPM')).toBeVisible();
          expect(
            lane.queryWorkoutPeriodHeartRate.mock.calls[1]?.[0].workouts,
          ).toEqual(
            lane.queryWorkoutPeriodHeartRate.mock.calls[0]?.[0].workouts,
          );
        } else {
          await waitFor(() => expect(screen.queryByText('120 BPM')).toBeNull());
          expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
        }
        expect(screen.queryByText('120 BPM')).toBeNull();
        expect(lane.requestReadAuthorizations).not.toHaveBeenCalled();
      } finally {
        await view.unmount();
      }
    } finally {
      AppState.currentState = before;
      sibling.close();
      lane.close();
      rmSync(directory, { recursive: true, force: true });
    }
  },
);
