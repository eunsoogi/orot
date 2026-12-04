import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { readIsolatedOverview } from '../../storage/secureDatabase';
import { OverviewMetrics } from './OverviewMetrics';
import { setup } from './testSupport/overviewWorkoutCardHarness';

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

test.each([false, true])(
  'ordinary return preserves the workout after unrelated SQL writes (canonical facade %s)',
  async canonicalFacade => {
    const directory = mkdtempSync(join(tmpdir(), 'workout-external-version-'));
    const file = join(directory, 'fixture.sqlite');
    const connection = openSqliteTestDatabase(file);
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
        const reads = lane.statements.mock.calls.length;
        const protection = jest.spyOn(
          conversationExecutionNative()!,
          'protectedDataAvailable',
        );
        const checks = protection.mock.calls.length;
        await act(async () => {
          lane.transition('inactive');
          await sibling.database.execute(
            'CREATE TABLE fixture_unrelated(value INTEGER)',
          );
          lane.transition('active');
        });
        await act(async () => {
          lane.transition('background');
          lane.transition('active');
        });
        expect(screen.getByText('120 BPM')).toBeVisible();
        expect(lane.statements).toHaveBeenCalledTimes(reads);
        expect(protection).toHaveBeenCalledTimes(checks);
        expect(lane.queryWorkoutPeriodHeartRate).toHaveBeenCalledTimes(1);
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
