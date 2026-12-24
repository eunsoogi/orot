import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedRepositories';
import { act, render, screen } from '@testing-library/react-native';
import { createRecordRepository } from '@orot/storage';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import { openLocalManualHistoryRepository } from '../../manualHistory/localRepository';
import { isCurrentLocalAgentMemoryDatabase } from '../../storage/secureDatabase';
import { mockManualHistoryScreenOwner } from '../testSupport/manualHistoryScreenOwner';
import {
  captureDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { createNavigationController } from '../../navigation/navigationController';
import { subscribeRecentMaterialChanges } from '../../storage/agentMemoryVisibilityEvents';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { SqlCipherAgentMemoryStorage } from '../../storage/agentMemoryStorage';
import { SavedMemoryDetail } from '../SavedMemoryDetail';
import { readSavedLocalMemoryDatabase } from '../savedLocalMemories';
import { bindSavedMemoryDatabase } from '../savedMemoryReturn';
import { unifySavedMemories } from '../unifiedSavedMemories';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';

test.each([
  'ordinary return',
  'unrelated committed memory',
  'selected source removal after retained commit',
] as const)('a settled original stays readable through %s', async scenario => {
  await withMigratedDatabase(
    async ({ database: sqlite }) => {
      const database = guardedNativeDatabase(sqlite);
      const records = createRecordRepository(database);
      mockManualHistoryScreenOwner(database, records);
      const repository = await openLocalManualHistoryRepository();
      const original = await repository.create({
        kind: 'note',
        title: 'Synthetic retained viewport original',
        details: 'Synthetic original retained body.',
        effectiveDate: { status: 'unknown' },
      });
      const history = jest.spyOn(records.manualHistory, 'history');
      const app = captureDisplayTransitions();
      const monitor = monitorDisplayCommits();
      const navigation = createNavigationController<'memory' | 'memory-detail'>(
        'memory',
      );
      const detail = navigation.push('memory-detail')!;
      const ownership: NavigationRouteOwnership = {
        isCurrent: () => {
          const snapshot = navigation.getSnapshot();
          return (
            !snapshot.isTransitioning &&
            snapshot.currentRoute.key === detail.key
          );
        },
        isRouteActive: () =>
          navigation.getSnapshot().currentRoute.key === detail.key,
        isRetained: () =>
          navigation
            .getSnapshot()
            .routes.some(route => route.key === detail.key),
        subscribe: navigation.subscribe,
      };
      const owner = () => isCurrentLocalAgentMemoryDatabase(database);
      const admittedReads: Promise<ReturnType<typeof unifySavedMemories>>[] =
        [];
      const load = jest.fn(() => {
        const read = (async () => {
          const rows = unifySavedMemories(
            await readSavedLocalMemoryDatabase(database, owner),
            await repository.list(),
          );
          bindSavedMemoryDatabase(rows, owner);
          return rows;
        })();
        admittedReads.push(read);
        return read;
      });
      const phase = (next: 'inactive' | 'background' | 'active') =>
        act(async () => {
          app.move(next);
          await Promise.all(admittedReads);
        });
      const paint = () => ({
        title: screen.queryByTestId('manual-history-current-title')?.props
          .children,
        body: screen.queryByTestId('history-memory-body')?.props.children,
        spinner: Boolean(screen.queryByText('기억을 불러오는 중이에요.')),
        alert: Boolean(screen.queryByRole('alert')),
      });
      const originalPaint = {
        title: original.title,
        body: original.details,
        spinner: false,
        alert: false,
      };
      const assertOriginal = () => {
        expect(navigation.getSnapshot().currentRoute.key).toBe(detail.key);
        expect(ownership.isCurrent()).toBe(true);
        expect(paint()).toEqual(originalPaint);
      };
      const painted: ReturnType<typeof paint>[] = [];
      const publication = jest.fn();
      const stopPublication = subscribeRecentMaterialChanges(publication);
      try {
        const view = await render(
          <SavedMemoryDetail
            memoryId={'manual-history:' + original.id}
            load={load}
            ownership={ownership}
            selectedOwner={owner}
          />,
          { wrapper: monitor.wrapper },
        );
        try {
          await screen.findByTestId('history-memory-body');
          assertOriginal();
          monitor.watch(() => painted.push(paint()));
          expect(load).toHaveBeenCalledTimes(1);
          expect(history).toHaveBeenCalledTimes(1);
          await phase('inactive');
          assertOriginal();
          await phase('background');
          assertOriginal();
          expect(load).toHaveBeenCalledTimes(1);
          expect(history).toHaveBeenCalledTimes(1);

          expect(publication).not.toHaveBeenCalled();
          let backgroundReadCount = load.mock.calls.length;
          if (scenario !== 'ordinary return') {
            const storage = new SqlCipherAgentMemoryStorage(database);
            await act(async () => {
              // The actual writer publishes only after its outer commit
              // settles. This is not a manual refresh or a forged event.
              await storage.append({
                id: 'synthetic-unrelated-preference',
                text: 'Synthetic unrelated preference.',
                vector: new Float32Array([1]),
                tags: [],
                entities: [],
                importance: 0.5,
                createdAt: 1000,
                reinforcements: 0,
                meta: {
                  memoryKey: 'synthetic-unrelated-preference',
                  kind: 'preference',
                  provenance: {
                    sourceIds: [],
                    reviewState: 'user_confirmed',
                  },
                },
              });
              await Promise.all(admittedReads);
            });
            expect(
              (await storage.listAllRecordsForPurge()).map(row => row.id),
            ).toContain('synthetic-unrelated-preference');
            expect(publication).toHaveBeenCalledTimes(1);
            backgroundReadCount = load.mock.calls.length;
          }

          const backgroundPaint = paint();
          await phase('active');
          const activePaint = paint();
          const observed = monitor.stop();
          expect(navigation.getSnapshot().currentRoute.key).toBe(detail.key);
          expect(ownership.isCurrent()).toBe(true);
          // Record the actual material-event read count alongside each paint
          // failure, without requiring an unrelated commit to re-read.
          expect({
            backgroundReadCount,
            backgroundPaint,
            activePaint,
            painted,
          }).toEqual({
            backgroundReadCount,
            backgroundPaint: originalPaint,
            activePaint: originalPaint,
            painted: Array.from({ length: observed }, () => originalPaint),
          });
          if (backgroundReadCount > 1) expect(observed).toBeGreaterThan(0);
          // Allow the genuine material commit to trigger its existing
          // read, but an ordinary unchanged return may never do so.
          if (scenario === 'ordinary return') {
            expect(load).toHaveBeenCalledTimes(1);
            expect(history).toHaveBeenCalledTimes(1);
          }
          if (scenario === 'selected source removal after retained commit') {
            await phase('background');
            await act(async () => {
              expect(await repository.delete(original.id)).toBe(true);
              await Promise.all(admittedReads);
            });
            expect(screen.queryByTestId('history-memory-body')).toBeNull();
            expect(
              screen.queryByTestId('manual-history-current-title'),
            ).toBeNull();
            await phase('active');
            expect(screen.queryByTestId('history-memory-body')).toBeNull();
            expect(await repository.list()).toEqual([]);
          }
        } finally {
          monitor.stop();
          await view.unmount();
        }
      } finally {
        stopPublication();
        history.mockRestore();
        app.restore();
      }
    },
    { file: true },
  );
});
