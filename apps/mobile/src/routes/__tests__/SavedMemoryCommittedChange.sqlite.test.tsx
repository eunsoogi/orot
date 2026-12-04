import {
  act,
  cleanup,
  fireEvent,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { runMigrations } from '@orot/storage';
import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { renderRecordsRouteTest as renderRoute } from '../testSupport/renderRecordsRouteTest';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { loadUnifiedLocalMemories } from '../../memory/unifiedSavedMemories';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { bindSavedMemoryDatabase } from '../../memory/savedMemoryReturn';

jest.mock('../../memory/unifiedSavedMemories', () => ({
  ...jest.requireActual('../../memory/unifiedSavedMemories'),
  loadUnifiedLocalMemories: jest.fn(async () => []),
}));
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

test.each(['append', 'tombstone'] as const)(
  'an open saved-memory list follows a committed %s without hiding its rows',
  async mode => {
    const fixture = createHealthEvidenceTestDatabase();
    const database = guardedNativeDatabase(fixture.database);
    const storage = new SqlCipherAgentMemoryStorage(database);
    const read = jest.fn(async () => {
      const rows = await readSavedLocalMemoryDatabase(database, () => true);
      bindSavedMemoryDatabase(rows, () => true);
      return rows;
    });
    const append = (id: string) =>
      storage.append({
        id,
        text: 'Synthetic memory ' + id,
        vector: new Float32Array([1]),
        tags: [],
        entities: [],
        importance: 0.5,
        createdAt: 1000,
        reinforcements: 0,
        meta: {
          memoryKey: id,
          kind: 'preference',
          provenance: { sourceIds: [], reviewState: 'user_confirmed' },
        },
      });
    try {
      await runMigrations(database);
      await append('first');
      await append('second');
      jest.mocked(loadUnifiedLocalMemories).mockImplementation(read);
      await renderRoute();
      await fireEvent.press(screen.getByTestId('records-open-memory'));
      const first = 'saved-memory-entry-first';
      await screen.findByTestId(first);
      const second = screen.getByTestId('saved-memory-entry-second');
      const reads = read.mock.calls.length;
      let release!: () => void;
      const held = new Promise<void>(resolve => {
        release = resolve;
      });
      // Hold the re-read so the in-between frame is observable.
      read.mockImplementationOnce(async () => {
        await held;
        const rows = await readSavedLocalMemoryDatabase(database, () => true);
        bindSavedMemoryDatabase(rows, () => true);
        return rows;
      });
      await act(async () => {
        if (mode === 'append') await append('added');
        else await storage.tombstone('first');
      });
      await waitFor(() => expect(read.mock.calls.length).toBe(reads + 1));
      // The displayed rows stay put while the committed change is read.
      expect(screen.getByTestId(first)).toBeVisible();
      expect(screen.getByTestId('saved-memory-entry-second')).toBe(second);
      await act(async () => release());
      if (mode === 'append') {
        expect(
          await screen.findByTestId('saved-memory-entry-added'),
        ).toBeVisible();
        expect(screen.getByTestId(first)).toBeVisible();
      } else {
        await waitFor(() => expect(screen.queryByTestId(first)).toBeNull());
      }
      expect(screen.getByTestId('saved-memory-entry-second')).toBeVisible();
      expect(read).toHaveBeenCalledTimes(reads + 1);
    } finally {
      await cleanup();
      fixture.close();
    }
  },
);
