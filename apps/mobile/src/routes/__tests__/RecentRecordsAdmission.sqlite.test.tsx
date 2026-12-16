import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/safeArea';
import { prepareBorrowedDatabase } from '../../../test-support/withMigratedDatabase';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import { loadRecentMaterial } from '../../generatedReports/recentMaterialReader';
import { act, screen, waitFor } from '@testing-library/react-native';
import type { PropsWithChildren } from 'react';
import { AppState } from 'react-native';
import { systemChoices } from '../../layout/testSupport/systemSelectionTestSupport';
import { voiceSettingsStore } from '../../voiceSettings/voiceSettingsStore';
import type { RecentMaterialReadyLease } from '../../generatedReports/certifiedRecentMaterialPage';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { openInterleavableRecentSourceDatabase } from '../../storage/testSupport/interleavableRecentSourceDatabase';
import type { AppNavigationRoute } from '../appNavigationRoute';
import { RecentMaterialReadinessContext } from '../RecentMaterialReadinessContext';
import {
  holdRecentTestPage,
  recentRouteProps,
  recentTestExecution,
  renderRecords,
} from '../testSupport/recentRecordsRouteTestSupport';

jest.mock('../../generatedReports/recentMaterialReader', () => ({
  loadRecentMaterial: jest.fn(async () => []),
}));
jest.mock('../recentSourceReader', () => ({
  loadRecentSourceMaterial: jest.fn(async () => []),
  readSelectedRecentRecording: jest.fn(),
}));

const metadataRow = 'records-recent-source-memory:agent:admitted-memory';
const retry = 'records-recent-sources-retry';

test.each(['settles', 'native-lock'] as const)(
  'Records Back retains the settled page while a writer is still open: %s',
  async mode => {
    const oldAppState = AppState.currentState;
    AppState.currentState = 'active';
    let protectedData = true;
    const verify = jest.fn(async () => protectedData);
    jest.mocked(conversationExecutionNative).mockReturnValue({
      ...recentTestExecution,
      protectedDataAvailable: verify,
    });
    const entered = holdRecentTestPage<void>();
    const release = holdRecentTestPage<void>();
    const update = 'UPDATE records_admission_fixture SET occupied=1';
    const f = openInterleavableRecentSourceDatabase(query => {
      if (query !== update) return;
      entered.resolve();
      return release.promise;
    });
    const lease: RecentMaterialReadyLease = {
      database: f.database,
      isCurrent: () => true,
    };
    const loadMaterial = jest.mocked(loadRecentMaterial).mockClear();
    loadMaterial.mockImplementation((before, options) => {
      if (!options) throw new Error('Missing fixture page owner.');
      return readProtectedRecentMaterialPage(lease, before, options);
    });
    function Ownership({ children }: PropsWithChildren) {
      return (
        <RecentMaterialReadinessContext.Provider value={lease}>
          {children}
        </RecentMaterialReadinessContext.Provider>
      );
    }
    let write: Promise<unknown> | undefined;
    const voiceLoad = jest
      .spyOn(voiceSettingsStore, 'loadVoicePairPresentation')
      .mockResolvedValue({
        settings: {
          mode: 'local',
          model: 'apple-system-speech',
          hasApiKey: false,
        },
        pairPresentationCurrent: null,
      });
    let mounted: Awaited<ReturnType<typeof renderRecords>> | undefined;
    try {
      await prepareBorrowedDatabase(f.database);
      await f.database.execute(
        'CREATE TABLE records_admission_fixture(occupied INTEGER)',
      );
      await f.database.execute(
        'INSERT INTO records_admission_fixture VALUES(0)',
      );
      await new SqlCipherAgentMemoryStorage(f.database).append({
        id: 'admitted-memory',
        text: 'Synthetic protected text stays out of the Records feed',
        vector: new Float32Array([1]),
        tags: [],
        entities: [],
        importance: 0.5,
        createdAt: Date.parse('2026-11-24T01:00:00Z'),
        reinforcements: 0,
        meta: {
          memoryKey: 'admitted-memory',
          kind: 'preference',
          provenance: { sourceIds: [], reviewState: 'user_confirmed' },
        },
      });
      const controller = createNavigationController<AppNavigationRoute>('root');
      mounted = await renderRecords(
        controller,
        { ...recentRouteProps(), documentImportService: undefined },
        true,
        Ownership,
      );
      expect(await screen.findByTestId(metadataRow)).toBeTruthy();
      await act(() => {
        controller.push('settings-provider');
      });
      const provider = await screen.findByTestId(
        'voice-feature-model-provider',
      );
      await waitFor(() => expect(provider).toBeEnabled());
      await waitFor(() =>
        expect(systemChoices('voice-feature-model-provider')).toEqual(
          expect.arrayContaining([
            expect.objectContaining({ id: 'local', label: 'Apple' }),
          ]),
        ),
      );
      verify.mockClear();
      write = f.database.execute(update);
      await entered.promise;
      await act(async () => {
        await controller.requestBack();
      });
      const displayed = await screen.findByTestId(metadataRow);
      expect(loadMaterial).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId(retry)).toBeNull();
      if (mode === 'native-lock') protectedData = false;
      await act(async () => {
        release.resolve();
        await write;
      });
      expect(screen.getByTestId(metadataRow)).toBe(displayed);
      expect(loadMaterial).toHaveBeenCalledTimes(1);
      expect(screen.queryByTestId(retry)).toBeNull();
      expect(
        screen.queryByText(
          'Synthetic protected text stays out of the Records feed',
        ),
      ).toBeNull();
    } finally {
      voiceLoad.mockRestore();
      release.resolve();
      await write?.catch(() => undefined);
      await mounted?.unmount();
      AppState.currentState = oldAppState;
      f.close();
    }
  },
  20_000,
);
