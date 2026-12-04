import { act, render, screen, waitFor } from '@testing-library/react-native';
import type { AgentMemoryService } from '@orot/agent-memory';
import type { RecordRepository } from '@orot/storage';
import { useSyncExternalStore } from 'react';
import { AppState, Text, View } from 'react-native';
import { createNavigationController } from '../../navigation/navigationController';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { useRecentSavedMaterial } from '../../routes/useRecentSavedMaterial';
import { recentTestExecution } from '../../routes/testSupport/recentRecordsRouteTestSupport';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { subscribeRecentSourceSaved } from '../../storage/recentSourceEvents';
import RecordingLibraryPanel from '../RecordingLibraryPanel';
import {
  createRecordingLibraryService,
  recordingLibraryService,
} from '../recordingLibraryService';
import { savedSource } from '../recordingScreenSupport';
import {
  confirmNativeDeletion,
  mockNativeDeletionAlert,
} from '../testSupport/nativeDeletionAlert';
import { resultGate } from '../testSupport/recordingSummaryRaceHarness';
import {
  SavedRecordingDeleteDockFixture,
  tapRecordingTrash,
} from '../testSupport/SavedRecordingDeleteDockFixture';

jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

const control = { ...savedSource, id: 'unrelated-recording' };
const sample = [savedSource, control];
const recentRows = (sources: typeof sample) =>
  sources.map(source => ({
    key: source.id,
    id: source.id,
    createdAt: source.ingestedAt,
  }));
const recentId = (id: string) => 'recent-repro-' + id;
const savedId = (id: string) => 'recording-library-item-' + id;

afterEach(() => jest.restoreAllMocks());

test.each([
  ['saved-recordings', 'cleanup'],
  ['saved-recordings', 'stale-read'],
  ['recent-records', 'cleanup'],
  ['recent-records', 'stale-read'],
] as const)(
  '%s removes the deleted row on detail Back with held %s',
  async (entry, held) => {
    AppState.currentState = 'active';
    jest
      .mocked(conversationExecutionNative)
      .mockReturnValue(recentTestExecution);
    const controller = createNavigationController<
      typeof entry | 'recording-review'
    >(entry);
    const cleanup = resultGate();
    const stale = resultGate();
    const alert = mockNativeDeletionAlert();
    let persisted = sample;
    let holdRead = false;
    let savedRevision = 0;
    const read = async () => {
      const captured = persisted;
      if (holdRead) {
        holdRead = false;
        await stale.wait();
      }
      return captured;
    };
    const service = createRecordingLibraryService({
      loadRepository: async () =>
        ({
          list: read,
          get: async (_kind: string, id: string) =>
            persisted.find(item => item.id === id) ?? null,
        }) as unknown as RecordRepository,
      openMemory: async () => ({}) as AgentMemoryService,
      assertRecordingStopped: async () => {},
      removeSource: async id => {
        persisted = persisted.filter(item => item.id !== id);
        notifyLocalSourceDeleted();
        return { sourceDeleted: true, memoriesDeleted: 0 };
      },
      audioDeletion: {
        reconcile: async () => {},
        stage: async () => {},
        commit: async () => {
          if (held === 'cleanup') await cleanup.wait();
        },
        restore: async () => {},
      },
    });
    let deletionCompleted = false;
    jest
      .spyOn(recordingLibraryService, 'deleteRecording')
      .mockImplementation(async (id, probe) => {
        const result = await service.deleteRecording(id, probe);
        deletionCompleted = true;
        return result;
      });
    let loadMore: (() => Promise<boolean>) | undefined;
    const loadRecent = async (cursor?: unknown) =>
      cursor ? recentRows(await read()).slice(0, 1) : recentRows(await read());
    function Recent({ active }: { active: boolean }) {
      const feed = useRecentSavedMaterial(
        active,
        undefined,
        loadRecent,
        true,
        true,
        undefined,
        subscribeRecentSourceSaved,
        true,
      );
      loadMore = feed.loadMore;
      return (
        <>
          {feed.rows.map(row => (
            <Text key={row.key} testID={recentId(row.id)}>
              {row.id}
            </Text>
          ))}
        </>
      );
    }
    let detailKey: string | undefined;
    const owner = {
      isCurrent: () => controller.getSnapshot().currentRoute.key === detailKey,
      subscribe: controller.subscribe,
    };
    const onBack = jest.fn(async () => {
      const returned = await controller.requestBack();
      return returned;
    });
    function Routes() {
      const { currentRoute } = useSyncExternalStore(
        controller.subscribe,
        controller.getSnapshot,
      );
      const detail = currentRoute.name === 'recording-review';
      return (
        <>
          <View accessibilityElementsHidden={detail}>
            {entry === 'saved-recordings' ? (
              <RecordingLibraryPanel
                observeDetailDeletion
                service={serviceWithoutSummaries}
                refreshKey={String(savedRevision)}
              />
            ) : (
              <Recent active={!detail} />
            )}
          </View>
          {detail && (
            <SavedRecordingDeleteDockFixture
              source={savedSource}
              active
              routeOwner={owner}
              onDeleted={onBack}
            />
          )}
        </>
      );
    }
    const serviceWithoutSummaries = {
      ...service,
      listSummaries: undefined,
      list: read,
    };
    const rowId = entry === 'saved-recordings' ? savedId : recentId;
    const view = await render(<Routes />);
    try {
      await screen.findByTestId(rowId(savedSource.id));
      if (held === 'stale-read') {
        await act(async () => {
          holdRead = true;
          if (entry === 'saved-recordings') {
            savedRevision++;
            await view.rerender(<Routes />);
          } else {
            void loadMore?.();
          }
        });
        await stale.entered;
      }
      await act(() => {
        detailKey = controller.push('recording-review')!.key;
        controller.registerLeaveGuard(detailKey, () => true);
      });
      await tapRecordingTrash();
      await confirmNativeDeletion(alert);
      if (held === 'cleanup') {
        await cleanup.entered;
        expect(persisted).toEqual([control]);
        expect(screen.getByTestId('recording-delete-progress')).toBeVisible();
        expect(deletionCompleted).toBe(false);
        expect(onBack).not.toHaveBeenCalled();
        await act(() => cleanup.release());
      }
      await waitFor(() =>
        expect(controller.getSnapshot().currentRoute.name).toBe(entry),
      );
      expect(deletionCompleted).toBe(true);
      expect(persisted).toEqual([control]);
      expect(onBack).toHaveBeenCalledTimes(1);
      const snapshot = () => ({
        target: screen.queryAllByTestId(rowId(savedSource.id)).length,
        control: screen.queryAllByTestId(rowId(control.id)).length,
      });
      const atReturn = snapshot();
      if (held === 'stale-read') {
        await act(() => stale.release());
      }
      expect(atReturn.control).toBe(1);
      expect(atReturn.target).toBe(0);
      expect(snapshot().control).toBe(1);
      expect(snapshot().target).toBe(0);
    } finally {
      await act(() => {
        cleanup.release();
        stale.release();
      });
    }
  },
);
