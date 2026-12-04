import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { act, screen } from '@testing-library/react-native';
import { runMigrations } from '@orot/storage';
import { AppState } from 'react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { AppNavigationRoute } from '../appNavigationRoute';
import {
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock(
  'react-native-safe-area-context',
  () => require('react-native-safe-area-context/jest/mock').default,
);
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));
jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(async () => []),
}));
jest.mock('../recentSourceReader', () => ({
  loadRecentSourceMaterial: jest.fn(async () => []),
  readSelectedRecentRecording: jest.fn(),
}));

test('canonical storage reveals saved Memory in the Records summary and a commit removes it', async () => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
  const f = openInterleavableRecentSourceDatabase();
  const database = guardedNativeDatabase(f.database);
  const memory = new SqlCipherAgentMemoryStorage(database);
  const id = 'synthetic-owned-memory';
  const rowKey = 'records-recent-source-memory:agent:' + id;
  jest.mocked(loadRecentMaterial).mockImplementation((before, options) => {
    if (!options) throw new Error('Missing fixture page owner.');
    return readProtectedRecentMaterialPage(
      { database, isCurrent: () => true },
      before,
      options,
    );
  });
  try {
    await runMigrations(database);
    await memory.append({
      id,
      text: 'Synthetic private memory text',
      vector: new Float32Array([1]),
      tags: [],
      entities: [],
      importance: 0.5,
      createdAt: Date.parse('2026-11-24T01:00:00Z'),
      reinforcements: 0,
      meta: {
        memoryKey: id,
        kind: 'preference',
        provenance: { sourceIds: [], reviewState: 'user_confirmed' },
      },
    });
    const controller = createNavigationController<AppNavigationRoute>('root');
    const view = await renderRecords(controller, recentRouteProps(), true);
    try {
      expect(await screen.findByTestId(rowKey)).toBeTruthy();
      expect(screen.queryByText('Synthetic private memory text')).toBeNull();

      expect(await screen.findByTestId(rowKey)).toBeTruthy();

      await act(async () => {
        await memory.tombstone(id);
      });
      expect(screen.queryByTestId(rowKey)).toBeNull();
    } finally {
      await act(async () => view.unmount());
    }
  } finally {
    f.close();
  }
});

test('return from Provider Settings does not report a retired Memory owner as a load error', async () => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue(recentTestExecution);
  const f = openInterleavableRecentSourceDatabase();
  const database = guardedNativeDatabase(f.database);
  const memory = new SqlCipherAgentMemoryStorage(database);
  const id = 'synthetic-owned-memory';
  const rowKey = 'records-recent-source-memory:agent:' + id;
  const replacement = openInterleavableRecentSourceDatabase();
  let current = database;
  jest.mocked(loadRecentMaterial).mockImplementation((before, options) => {
    if (!options) throw new Error('Missing fixture page owner.');
    const owner = current;
    return readProtectedRecentMaterialPage(
      { database: owner, isCurrent: () => owner === current },
      before,
      options,
    );
  });
  try {
    await runMigrations(database);
    await memory.append({
      id,
      text: 'Synthetic private memory text',
      vector: new Float32Array([1]),
      tags: [],
      entities: [],
      importance: 0.5,
      createdAt: Date.parse('2026-11-24T01:00:00Z'),
      reinforcements: 0,
      meta: {
        memoryKey: id,
        kind: 'preference',
        provenance: { sourceIds: [], reviewState: 'user_confirmed' },
      },
    });
    const controller = createNavigationController<AppNavigationRoute>('root');
    const view = await renderRecords(controller, recentRouteProps(), true);
    try {
      expect(await screen.findByTestId(rowKey)).toBeTruthy();
      expect(screen.queryByText('Synthetic private memory text')).toBeNull();

      await act(async () => {
        controller.push('settings-provider');
      });
      expect(controller.getSnapshot().currentRoute.name).toBe(
        'settings-provider',
      );
      await runMigrations(replacement.database);
      await new SqlCipherAgentMemoryStorage(replacement.database).append({
        id: 'synthetic-replacement-memory',
        text: 'Synthetic private memory text',
        vector: new Float32Array([1]),
        tags: [],
        entities: [],
        importance: 0.5,
        createdAt: Date.parse('2026-11-24T01:00:00Z'),
        reinforcements: 0,
        meta: {
          memoryKey: 'synthetic-replacement-memory',
          kind: 'preference',
          provenance: { sourceIds: [], reviewState: 'user_confirmed' },
        },
      });

      await act(async () => {
        current = replacement.database;
        notifyLocalDataCleared();
        await controller.requestBack();
      });
      expect(controller.getSnapshot().currentRoute.name).toBe('root');
      expect(
        await screen.findByTestId(
          'records-recent-source-memory:agent:synthetic-replacement-memory',
        ),
      ).toBeVisible();
      expect(screen.queryByTestId(rowKey)).toBeNull();
      expect(screen.queryByTestId('records-recent-sources-error')).toBeNull();
    } finally {
      await act(async () => view.unmount());
    }
  } finally {
    replacement.close();
    f.close();
  }
});
