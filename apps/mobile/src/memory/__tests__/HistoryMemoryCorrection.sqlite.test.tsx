import { createRecordRepository, runMigrations } from '@orot/storage';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { seedMemoryHistory } from '../../../e2e/memoryHistorySeed';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { agentMemoryDatabaseFacade } from '../../storage/agentMemoryDatabaseFacade';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { providerDiagnostic } from '../../providers/diagnostics';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
  openLocalStorage,
} from '../../storage/secureDatabase';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { loadUnifiedLocalMemories } from '../unifiedSavedMemories';

const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

// Jest leaves Metro imports lazy. Compile the actual loaders for this host test.
function mockCompileMemoryLoader(path: string) {
  const { readFileSync } = require('node:fs');
  const { dirname, resolve } = require('node:path');
  const { runInNewContext } = require('node:vm');
  const { transformSync } = require('@babel/core');
  const resolveModule = (
    require as NodeRequire & {
      resolve(name: string, options?: { paths: string[] }): string;
    }
  ).resolve;
  const filename = resolveModule(path);
  const { code } = transformSync(readFileSync(filename, 'utf8'), {
    filename,
    babelrc: false,
    configFile: false,
    presets: [resolveModule('@react-native/babel-preset')],
    plugins: [
      resolveModule('@babel/plugin-transform-dynamic-import', {
        paths: [resolveModule('@babel/preset-env')],
      }),
    ],
  });
  const module = { exports: {} };
  runInNewContext(code, {
    module,
    exports: module.exports,
    require: (name: string) =>
      require(name.startsWith('.') ? resolve(dirname(filename), name) : name),
  });
  return module.exports;
}

jest.mock('../unifiedSavedMemories', () =>
  mockCompileMemoryLoader('../unifiedSavedMemories'),
);
jest.mock('../savedLocalMemories', () =>
  mockCompileMemoryLoader('../savedLocalMemories'),
);
jest.mock('../openSavedGeneratedReportReferences', () =>
  mockCompileMemoryLoader('../openSavedGeneratedReportReferences'),
);
jest.unmock('../../assistantAppearance/appearanceStore');
jest.mock('../../layout/AppSymbol', () => ({ AppSymbol: () => null }));
jest.mock('../../providers/diagnostics', () => ({
  providerDiagnostic: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
  openLocalStorage: jest.fn(),
}));

it('reopens the exact committed dated correction in the same Memory detail', async () => {
  const previousState = AppState.currentState;
  AppState.currentState = 'active';
  const directory = mkdtempSync(join(tmpdir(), 'history-memory-correction-'));
  const path = join(directory, 'memory.sqlite');
  const sqlite = createHealthEvidenceTestDatabase(path);
  let delaySavedMemoryRead = false;
  let waitingReads = 0;
  const database = guardedNativeDatabase(
    sqlite.database,
    undefined,
    async (work, observe) => {
      try {
        await sqlite.database.transaction(tx =>
          work({
            ...tx,
            async execute(query, parameters) {
              // Each catalog read is individually within the 10s UI budget.
              // Keep its real transaction slot held during the simulated native delay.
              if (
                delaySavedMemoryRead &&
                query ===
                  'SELECT source_id FROM agent_memory_removed_sources ORDER BY source_id'
              ) {
                waitingReads += 1;
                try {
                  await new Promise(resolve => setTimeout(resolve, 6_000));
                } finally {
                  waitingReads -= 1;
                }
              }
              return tx.execute(query, parameters);
            },
          }),
        );
        observe('committed');
      } catch (error) {
        observe('rolled_back');
        throw error;
      }
    },
  );
  const facade = agentMemoryDatabaseFacade(database);
  const load = jest.fn(loadUnifiedLocalMemories);
  try {
    await runMigrations(database);
    const records = createRecordRepository(database);
    jest.mocked(openLocalStorage).mockResolvedValue(records);
    jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(facade);
    jest
      .mocked(isCurrentLocalAgentMemoryDatabase)
      .mockImplementation(owner => owner === facade);
    // Use the stock date fixture so the regression is independent of the
    // unified-list acceptance fixture and its extra saved memories.
    await seedMemoryHistory('known');
    const [original] = await records.manualHistory.list();
    expect(original).toMatchObject({
      title: 'Synthetic known original',
      effectiveDate: { status: 'unknown' },
    });
    const view = await render(
      <SavedMemoryDetail
        memoryId={'manual-history:' + original.id}
        load={load}
      />,
    );
    try {
      await expect(load.mock.results[0]?.value).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'manual-history:' + original.id }),
        ]),
      );
      await fireEvent.press(
        await screen.findByTestId('manual-history-correct'),
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-history-title-input'),
        'Synthetic history before correction',
      );
      await fireEvent.changeText(
        screen.getByTestId('manual-history-details-input'),
        'Synthetic details recorded by the user.',
      );
      await fireEvent.press(screen.getByTestId('manual-history-date-unknown'));
      await fireEvent.press(
        screen.getByTestId('manual-history-open-date-picker'),
      );
      // Only the UIKit selection comes from the host. The form and save path are real.
      await fireEvent(
        screen.getByTestId('manual-history-date-sheet-anchor', {
          includeHiddenElements: true,
        }),
        'result',
        {
          nativeEvent: { date: '2024-02-09' },
        },
      );
      jest.useFakeTimers();
      delaySavedMemoryRead = true;
      jest.mocked(providerDiagnostic).mockClear();
      await fireEvent.press(screen.getByTestId('manual-history-save'));
      expect(waitingReads).toBe(1);

      // An independent SQLite connection cannot see a write from an uncommitted transaction.
      const committed = createHealthEvidenceTestDatabase(path);
      const visibleRows = await createRecordRepository(committed.database)
        .manualHistory.list()
        .finally(committed.close);
      const corrected = visibleRows.find(
        row => row.supersedesId === original.id,
      )!;
      expect(corrected).toMatchObject({
        supersedesId: original.id,
        title: 'Synthetic history before correction',
        effectiveDate: { status: 'known', date: '2024-02-09' },
      });
      await act(async () => jest.advanceTimersByTimeAsync(10_000));
      expect(providerDiagnostic).not.toHaveBeenCalledWith(
        'storage',
        'saved_memory_wait',
        'timeout',
      );
      expect(load).toHaveBeenCalledTimes(2);
      await expect(load.mock.results.at(-1)?.value).resolves.toEqual(
        expect.arrayContaining([
          expect.objectContaining({ id: 'manual-history:' + corrected.id }),
        ]),
      );
      expect(await records.manualHistory.history(original.id)).toEqual([
        original,
        corrected,
      ]);
      expect(
        screen.getByTestId('manual-history-current-title').props.children,
      ).toBe(corrected.title);
      expect(
        screen.getByTestId('manual-history-date-detail').props.children,
      ).toBe('기준일: 2024-02-09');
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      await view.unmount();
      if (delaySavedMemoryRead) {
        await jest.advanceTimersByTimeAsync(12_000);
        jest.useRealTimers();
      }
    }
  } finally {
    AppState.currentState = previousState;
    sqlite.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
