// A historical body restore opened from the memory list or the recent feed
// reads only while the selected row's database still owns the detail. The
// hook is compiled with dynamic-import support so the reader mock applies.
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

test.each([
  ['list', false],
  ['list', true],
  ['recent', false],
  ['recent', true],
] as const)(
  'historical source reader uses the owner of %s, replaced=%s',
  async (entry, replaced) => {
    const row = {
      id: 'synthetic-memory',
      text: 'QA placeholder',
      createdAt: 1000,
      kind: 'reviewed_interaction',
      provenance: { reviewState: 'user_reviewed', sourceIds: [] },
      unavailableReason: 'unverifiable_parent',
    } as const;
    let onB = false,
      loadCount = 0;
    const material = {
      key: 'memory:synthetic-memory',
      id: row.id,
      origin: 'memory',
      createdAt: '2030-01-01T00:00:00Z',
    } as const;
    bindCatalogRowOwner(material, () => !onB);
    jest.mocked(loadRecentMaterial).mockResolvedValue([material]);
    let signal!: () => void, release!: () => void;
    const start = new Promise<void>(r => (signal = r)),
      gate = new Promise<void>(r => (release = r));
    jest.mocked(loadUnifiedLocalMemories).mockImplementation(async () => {
      if (entry === 'recent' || ++loadCount > 1) {
        signal();
        await gate;
      }
      const b = onB;
      const rows = [{ ...row }];
      bindSavedMemoryDatabase(rows, () => onB === b);
      return rows as never;
    });
    const bodies: string[] = [];
    jest
      .mocked(readHistoricalSavedMemory)
      .mockImplementation(async (id, current) => {
        if (!current?.()) return null;
        bodies.push(onB ? 'B historical source' : 'A historical source');
        return { id, text: bodies.at(-1)!, createdAt: row.createdAt };
      });
    try {
      await renderRoute();
      if (entry === 'list') {
        await fireEvent.press(screen.getByTestId('records-open-memory'));
        await fireEvent.press(
          await screen.findByTestId('saved-memory-entry-' + row.id),
        );
      } else {
        await fireEvent.press(
          await screen.findByTestId('records-recent-source-' + material.key),
        );
      }
      await start;
      onB = replaced;
      await act(async () => release());
      expect(screen.queryByText('B historical source')).toBeNull();
      expect(bodies).toEqual(replaced ? [] : ['A historical source']);
    } finally {
      release();
      await cleanup();
      jest.restoreAllMocks();
    }
  },
);
