// A saved-memory detail whose selected database was replaced reads nothing
// from the replacement: neither a memory commit nor the retired screen
// starts another list or original read.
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
jest.mock('../../memory/useSavedMemories', () =>
  mockCompileHistoricalMemoryModule('../../memory/useSavedMemories'),
);
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { renderRecordsRouteTest as renderRoute } from '../testSupport/renderRecordsRouteTest';
import { loadUnifiedLocalMemories } from '../../memory/unifiedSavedMemories';
jest.mock('../../memory/unifiedSavedMemories', () => ({
  ...jest.requireActual('../../memory/unifiedSavedMemories'),
  loadUnifiedLocalMemories: jest.fn(async () => []),
}));
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
jest.mock('../../memory/resumeStatementMemoryAfterRead', () => ({
  resumeStatementMemoryAfterRead: jest.fn(),
}));
jest.mock('../../generatedReports/readers', () => ({
  openGeneratedReportReader: jest.fn(),
}));
jest.mock('../../medicalDocuments/medicalDocumentDeletion', () => ({
  deleteMedicalDocument: jest.fn(),
}));
jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(async () => []),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

beforeEach(() => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
});

import { bindSavedMemoryDatabase } from '../../memory/savedMemoryReturn';
import { cleanup } from '@testing-library/react-native';
jest.mock('../../memory/openSavedGeneratedReportReferences');

import { readHistoricalSavedMemory } from '../../storage/readHistoricalSavedMemory';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { bindCatalogRowOwner } from '../../generatedReports/catalogRowOwner';
jest.mock('../../storage/readHistoricalSavedMemory', () => ({
  readHistoricalSavedMemory: jest.fn(),
}));

import { historicalMemoryFixture } from '../../memory/testSupport/historicalMemoryFixture';
jest.mock('@orot/agent-memory', () => ({
  ...jest.requireActual('@orot/agent-memory'),
  createAgentMemory: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(() => true),
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));

import { openSqliteTestDatabase } from '../../../../../packages/storage/__tests__/sqliteTestDatabase';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import type { SqlDatabase } from '@orot/storage';
const { mkdtempSync, rmSync } = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');

import { notifyCommittedAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';
const scenario = [
  ['recent', 'screen'],
  ['recent', 'commit'],
  ['list', 'screen'],
  ['list', 'commit'],
] as const;
test.each(scenario)(
  'retired detail from %s reads no replacement list after %s',
  async (entry, trigger) => {
    const replaced = true;
    const a = await historicalMemoryFixture(true);
    const dir = mkdtempSync(join(tmpdir(), 'orot-qa-memory-owner-'));
    const file = join(dir, 'second.db');
    // Perform the same list/metadata read that normally precedes selecting a row.
    const seeded = await readSavedLocalMemoryDatabase(a.guarded, () => true);
    expect(seeded.find(x => x.id === a.id)?.unavailableReason).toBeTruthy();
    expect(
      (
        await a.db.execute(
          'SELECT memory_id FROM memory_parent_quarantine WHERE memory_id=?',
          [a.id],
        )
      ).rows,
    ).toHaveLength(1);
    await a.db.execute('VACUUM INTO ?', [file]);
    const b = openSqliteTestDatabase(file);
    const bodySQL: string[] = [],
      listLoads: string[] = [],
      readerCalls: string[] = [];
    let current = 'A';
    const listSQL: string[] = [];
    const trace = (db: SqlDatabase, label: string) =>
      guardedNativeDatabase({
        execute: db.execute.bind(db),
        transaction: <T,>(op: Parameters<SqlDatabase['transaction']>[0]) =>
          db.transaction(tx =>
            op({
              ...tx,
              execute: (sql: string, args?: never[]) => {
                if (
                  sql.includes(
                    'SELECT id, record_json FROM agent_memory_records ORDER BY id',
                  )
                )
                  listSQL.push(label);
                if (sql.includes('SELECT m.record_json, q.revision'))
                  bodySQL.push(label);
                return tx.execute(sql, args);
              },
            }),
          ) as Promise<T>,
      });
    const A = trace(a.db, 'A'),
      B = trace(b.database, 'B');
    const opened = jest.mocked(openLocalAgentMemoryDatabase);
    opened.mockImplementation(async () => (current === 'A' ? A : B) as never);
    const mat = {
      key: 'memory:' + a.id,
      id: a.id,
      origin: 'memory',
      createdAt: '2030-01-01T00:00:00Z',
    } as const;
    bindCatalogRowOwner(mat, () => current === 'A');
    jest.mocked(loadRecentMaterial).mockResolvedValue([mat]);
    let calls = 0,
      signal!: () => void,
      release!: () => void;
    const started = new Promise<void>(r => (signal = r)),
      gate = new Promise<void>(r => (release = r));
    jest.mocked(loadUnifiedLocalMemories).mockImplementation(async () => {
      if (entry === 'recent' || ++calls > 1) {
        signal();
        await gate;
      }
      const at = current;
      listLoads.push(at);
      const rows = await readSavedLocalMemoryDatabase(
        at === 'A' ? A : B,
        () => at === current,
      );
      bindSavedMemoryDatabase(rows, () => current === at);
      return rows;
    });
    jest
      .mocked(readHistoricalSavedMemory)
      .mockImplementation(async (id, isCurrent) => {
        readerCalls.push(current);
        return jest
          .requireActual<
            typeof import('../../storage/readHistoricalSavedMemory')
          >('../../storage/readHistoricalSavedMemory')
          .readHistoricalSavedMemory(id, isCurrent);
      });
    try {
      await renderRoute();
      if (entry === 'list') {
        await fireEvent.press(screen.getByTestId('records-open-memory'));
        await fireEvent.press(
          await screen.findByTestId('saved-memory-entry-' + a.id),
        );
      } else
        await fireEvent.press(
          await screen.findByTestId('records-recent-source-' + mat.key),
        );
      await started;
      if (replaced) current = 'B';
      await act(async () => release());
      // The retired detail offers no reload that could only fail again.
      expect(screen.getByText('이 기억은 더 이상 볼 수 없어요.')).toBeTruthy();
      expect(screen.queryByText('다시 불러오기')).toBeNull();
      const sqlBefore = listSQL.length;
      const loadsBefore = listLoads.length;
      if (trigger === 'commit')
        await act(async () => {
          await B.execute('CREATE TABLE qa_committed_event (id INTEGER)');
          notifyCommittedAgentMemoryVisibility(B);
        });
      await act(async () => {});
      expect(readerCalls).toEqual([]);
      expect(screen.queryByText(a.retained.text)).toBeNull();
      expect(listLoads.slice(loadsBefore)).toEqual([]);
      expect(listSQL.slice(sqlBefore)).toEqual([]);
    } finally {
      release();
      await cleanup();
      b.close();
      a.close();
      rmSync(dir, { recursive: true, force: true });
      jest.restoreAllMocks();
    }
  },
);
