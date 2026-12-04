import { createAgentMemory } from '@orot/agent-memory';
import { runMigrations } from '@orot/storage';
import { AppState } from 'react-native';
import { seedHistoricalMemory } from '../../../e2e/historicalMemorySeed';
import { setupVisitQuestionPeriods } from '../../storage/visitQuestionPeriods';
import { openOwnedHistoricalMemoryFixture } from '../testSupport/ownedHistoricalMemoryFixture';
import { act, render, screen } from '@testing-library/react-native';
import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { loadSavedLocalMemories } from '../savedLocalMemories';
import {
  checkProtection,
  resetHistoricalProtectionMock,
} from '../testSupport/historicalMemoryFixture';
// Load actual Metro lazy modules in Jest, outside the app graph.
function mockCompileHistoricalMemoryModule(path: string) {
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
  const transformed = transformSync(readFileSync(filename, 'utf8'), {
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
  runInNewContext(transformed!.code!, {
    module,
    exports: module.exports,
    setTimeout,
    clearTimeout,
    require: (name: string) =>
      require(name.startsWith('.') ? resolve(dirname(filename), name) : name),
  });
  return module.exports;
}
jest.mock('../useSavedMemories', () =>
  mockCompileHistoricalMemoryModule('../useSavedMemories'),
);
jest.mock('../unifiedSavedMemories', () =>
  mockCompileHistoricalMemoryModule('../unifiedSavedMemories'),
);
jest.mock('../savedLocalMemories', () =>
  mockCompileHistoricalMemoryModule('../savedLocalMemories'),
);
jest.mock('../../storage/secureDatabase', () => ({
  openLocalAgentMemoryDatabase: jest.fn(),
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../manualHistory/localRepository', () => ({
  openLocalManualHistoryRepository: async () => ({ list: async () => [] }),
}));
jest.mock('../openSavedGeneratedReportReferences', () => ({
  openSavedGeneratedReportReferences: async () => ({
    listSavedGeneratedReportReferences: async () => [],
    listSavedConversationAnswers: async () => [],
  }),
}));
jest.mock('../resumeStatementMemoryAfterRead', () => ({
  resumeStatementMemoryAfterRead: jest.fn(),
}));
jest.mock('@orot/agent-memory', () => ({
  ...jest.requireActual('@orot/agent-memory'),
  createAgentMemory: jest.fn(() => {
    throw new Error('Do not open an AI memory engine from Memory Detail.');
  }),
}));
jest.mock('../../ragConversation/conversationExecutionNative');
beforeEach(resetHistoricalProtectionMock);

function gate() {
  let release!: () => void;
  const promise = new Promise<void>(resolve => {
    release = resolve;
  });
  return { promise, release };
}

test.each(['same retained bytes', 'deleted record', 'replaced owner'] as const)(
  'selected Memory waits for a real uncommitted write: %s',
  async outcome => {
    const file = await openOwnedHistoricalMemoryFixture(true);
    const replacement = openSqliteTestDatabase(':memory:');
    const replacementReads = jest.spyOn(replacement.database, 'transaction');
    const confirmationEntered = gate();
    const confirm = gate();
    const statementApplied = gate();
    const commit = gate();
    const unavailable =
      /이 기억의 저장된 내용을 표시할 수 없어요|이 기억은 더 이상 볼 수 없어요/;
    let writer: Promise<void> | undefined;
    let view: Awaited<ReturnType<typeof render>> | undefined;
    try {
      // Hold delivery of the selected detail's first snapshot transaction
      // after SQLite releases it, so a real write can overlap that delivery.
      const transact = file.db.transaction.bind(file.db);
      let held = false;
      file.db.transaction = async operation => {
        let snapshot = false;
        await transact(tx =>
          operation(
            Object.assign(Object.create(tx), {
              execute(query: string, parameters?: unknown[]) {
                if (query.includes('memory_parent_quarantine q'))
                  snapshot = true;
                return tx.execute(query, parameters as never);
              },
            }),
          ),
        );
        if (snapshot && !held) {
          held = true;
          confirmationEntered.release();
          await confirm.promise;
        }
      };
      view = await render(<SavedMemoryDetail memoryId={file.id} />);
      await confirmationEntered.promise;

      // Hold an actual write after its SQL statement runs but before SQLite commits.
      // Metadata changes exercise the same row without changing its retained bytes.
      writer = file.guarded.transaction(async tx => {
        const result = await tx.execute(
          outcome === 'deleted record'
            ? 'DELETE FROM agent_memory_records WHERE id = ?'
            : 'UPDATE agent_memory_records SET recent_legacy_pending = 1 WHERE id = ?',
          [file.id],
        );
        expect(result.rowsAffected).toBe(1);
        statementApplied.release();
        await commit.promise;
      });
      await Promise.race([statementApplied.promise, writer]);
      await act(async () => {
        confirm.release();
        await new Promise<void>(resolve => setImmediate(resolve));
      });
      expect(screen.queryByTestId('saved-memory-verbatim')).toBeNull();
      expect(screen.queryByText(unavailable)).toBeNull();

      if (outcome === 'replaced owner') {
        // The old handle cannot borrow a newly opened owner's protected proof.
        jest
          .mocked(openLocalAgentMemoryDatabase)
          .mockResolvedValue(guardedNativeDatabase(replacement.database));
      }
      await act(async () => {
        commit.release();
        await writer;
      });

      if (outcome === 'same retained bytes') {
        const body = await screen.findByTestId('saved-memory-verbatim');
        expect(body).toHaveProp('children', file.retained.text);
        expect(body.props.selectable).toBeFalsy();
      } else {
        expect(await screen.findByText(unavailable)).toBeTruthy();
        expect(screen.queryByTestId('saved-memory-verbatim')).toBeNull();
      }
      expect(replacementReads).not.toHaveBeenCalled();
      expect(checkProtection).not.toHaveBeenCalled();
      expect(
        (
          await file.db.execute(
            'SELECT record_json FROM agent_memory_records WHERE id = ?',
            [file.id],
          )
        ).rows,
      ).toEqual(
        outcome === 'deleted record' ? [] : [{ record_json: file.raw }],
      );
    } finally {
      confirm.release();
      commit.release();
      await Promise.allSettled([writer]);
      await view?.unmount();
      replacement.close();
      file.close();
    }
  },
);

test('native synthetic seed reaches stock Memory detail and keeps the same body after foregrounding', async () => {
  const { mkdtempSync, rmSync } = require('node:fs');
  const { tmpdir } = require('node:os');
  const { join } = require('node:path');
  const directory = mkdtempSync(join(tmpdir(), 'native-historical-memory-'));
  const owner = openSqliteTestDatabase(join(directory, 'memory.db'));
  const database = guardedNativeDatabase(owner.database);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(database);
  jest
    .mocked(isCurrentLocalAgentMemoryDatabase)
    .mockImplementation(current => current === database);
  jest
    .mocked(createAgentMemory)
    .mockImplementationOnce(
      jest.requireActual('@orot/agent-memory').createAgentMemory,
    );
  try {
    await runMigrations(owner.database);
    await owner.database.transaction(setupVisitQuestionPeriods);
    const original = await seedHistoricalMemory(database);
    expect(original.text).toBe(
      '사용자가 2026-11-01T09:00:00+09:00 예약을 위해 검토한 질문:\n1. 합성 기록을 다음 진료에서 어떻게 확인할까요?',
    );
    const row = (await loadSavedLocalMemories()).find(
      memory => memory.id === original.id,
    );
    expect(row?.unavailableReason).toBeTruthy();
    expect(row?.text).not.toContain(original.text);
    const view = await render(<SavedMemoryDetail memoryId={original.id} />);
    try {
      expect(
        (await screen.findByTestId('saved-memory-verbatim')).props.children,
      ).toBe(original.text);
      const shown = screen.getByTestId('saved-memory-verbatim');
      const checksBeforeReturn = checkProtection.mock.calls.length;
      for (const phase of ['background', 'active'] as const)
        await act(async () => {
          AppState.currentState = phase;
          for (const [, listener] of jest.mocked(AppState.addEventListener).mock
            .calls)
            listener(phase);
        });
      // The same body stays through the app switch with no new check.
      expect(screen.getByTestId('saved-memory-verbatim')).toBe(shown);
      expect(checkProtection.mock.calls.length).toBe(checksBeforeReturn);
      expect(createAgentMemory).toHaveBeenCalledTimes(1);
    } finally {
      await view.unmount();
    }
  } finally {
    owner.close();
    rmSync(directory, { recursive: true, force: true });
  }
});
