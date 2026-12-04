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

test.each(['append', 'tombstone'])(
  'a failed read on Back after a committed %s shows failure, then Retry converges',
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
      jest.mocked(loadUnifiedLocalMemories).mockImplementation(read);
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
        else await storage.tombstone('review-first');
      });
      expect(signal).toHaveBeenCalled();
      const ids = (await read()).map(row => row.id);
      const onReturn = jest.mocked(loadUnifiedLocalMemories);
      const before = onReturn.mock.calls.length;
      onReturn.mockRejectedValueOnce(
        new Error('synthetic transient SQLite read failure'),
      );
      await act(async () => {
        expect(await navigation.requestBack()).toBe(true);
      });
      await waitFor(() => expect(onReturn).toHaveBeenCalledTimes(before + 1));
      expect(navigation.getSnapshot().currentRoute.name).toBe('manual-history');
      expect(ids.includes('review-new')).toBe(mode === 'append');
      expect(ids.includes('review-first')).toBe(mode === 'append');
      // Rows the commit changed are not kept behind a silent read failure.
      expect(await screen.findByText('다시 시도')).toBeTruthy();
      expect(screen.queryByTestId(first)).toBeNull();
      // Retry reads the DB and shows its committed truth.
      await fireEvent.press(screen.getByText('다시 시도'));
      if (mode === 'append')
        expect(
          await screen.findByTestId('saved-memory-entry-review-new'),
        ).toBeTruthy();
      else {
        await screen.findByTestId('saved-memory-entry-review-other');
        expect(screen.queryByTestId(first)).toBeNull();
      }
    } finally {
      stop();
      await cleanup();
      f.close();
    }
  },
);
