import { recentTestExecution } from '../testSupport/recentRecordsRouteTestSupport';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { renderRecordsRouteTest as renderRoute } from '../testSupport/renderRecordsRouteTest';
import { loadUnifiedLocalMemories } from '../../memory/unifiedSavedMemories';
jest.mock('../../memory/unifiedSavedMemories', () => ({
  ...jest.requireActual('../../memory/unifiedSavedMemories'),
  loadUnifiedLocalMemories: jest.fn(async () => []),
}));
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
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

import { runMigrations } from '@orot/storage';
import { cleanup } from '@testing-library/react-native';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { readSavedLocalMemoryDatabase } from '../../memory/savedLocalMemories';
import { bindSavedMemoryDatabase } from '../../memory/savedMemoryReturn';
import { subscribeAgentMemoryVisibility } from '../../storage/agentMemoryVisibilityEvents';

test.each(['append', 'tombstone', 'unchanged'] as const)(
  'a saved memory commit while another detail is open shows on Back: %s',
  async mode => {
    const f = createHealthEvidenceTestDatabase();
    const db = guardedNativeDatabase(f.database);
    const storage = new SqlCipherAgentMemoryStorage(db);
    const signal = jest.fn();
    const stop = subscribeAgentMemoryVisibility(db, () => true, signal);
    const read = async () => {
      const rows = await readSavedLocalMemoryDatabase(db, () => true);
      bindSavedMemoryDatabase(rows, () => true);
      return rows;
    };
    const append = async (id: string) =>
      storage.append({
        id,
        text: 'Visible ' + id,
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
      await runMigrations(db);
      await append('review-first');
      await append('review-other');
      const load = jest
        .mocked(loadUnifiedLocalMemories)
        .mockImplementation(read);
      const navigation = await renderRoute();
      await fireEvent.press(screen.getByTestId('records-open-memory'));
      const first = 'saved-memory-entry-review-first';
      await screen.findByTestId(first);
      await fireEvent.press(
        screen.getByTestId('saved-memory-entry-review-other'),
      );
      expect(navigation.getSnapshot().currentRoute.name).not.toBe(
        'manual-history',
      );
      signal.mockClear();
      await act(async () => {
        if (mode === 'append') await append('review-new');
        else if (mode === 'tombstone') await storage.tombstone('review-first');
      });
      expect(signal).toHaveBeenCalledTimes(mode === 'unchanged' ? 0 : 1);
      const loads = load.mock.calls.length;
      const ids = (await read()).map(row => row.id);
      await act(async () => {
        expect(await navigation.requestBack()).toBe(true);
      });
      expect(navigation.getSnapshot().currentRoute.name).toBe('manual-history');
      if (mode === 'unchanged') {
        // An unchanged Back keeps the list without another read.
        expect(screen.getByTestId(first)).toBeTruthy();
        expect(load).toHaveBeenCalledTimes(loads);
      } else if (mode === 'append') {
        expect(ids).toContain('review-new');
        await waitFor(() =>
          expect(
            screen.queryByTestId('saved-memory-entry-review-new'),
          ).not.toBeNull(),
        );
      } else {
        expect(ids).not.toContain('review-first');
        await waitFor(() =>
          expect(Boolean(screen.queryByTestId(first))).toBe(false),
        );
      }
      expect(load).toHaveBeenCalledTimes(
        loads + (mode === 'unchanged' ? 0 : 1),
      );
    } finally {
      stop();
      await cleanup();
      f.close();
    }
  },
);
