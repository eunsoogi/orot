import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/hiddenSymbols';
import '../../../test-support/mocks/ownedRepositories';
import { createRecordRepository } from '@orot/storage';
import { act, render, screen } from '@testing-library/react-native';
import { withMigratedDatabase } from '../../../test-support/withMigratedDatabase';
import {
  captureDisplayTransitions,
  monitorDisplayCommits,
} from '../../../test-support/displayTransitions';
import { seedRecordsReading } from '../../../e2e/recordsReadingFixture';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import { createConversationArtifactStorage } from '../../storage/conversationArtifactStorage';
import { mockManualHistoryScreenOwner } from '../testSupport/manualHistoryScreenOwner';
import { SavedMemoryDetail } from '../SavedMemoryDetail';

import {
  bookmarkLoader,
  seedAnswer,
  detailRoute,
} from '../testSupport/savedBookmarkForegroundFixture';

jest.mock('../openSavedGeneratedReportReferences');

test.each(['answer', 'report'] as const)(
  'keeps ordinary saved %s return and settles a changed catalog without stale body',
  async kind => {
    await withMigratedDatabase(
      async ({ database: sqlite }) => {
        const database = guardedNativeDatabase(sqlite);
        mockManualHistoryScreenOwner(
          database,
          createRecordRepository(database),
        );
        const body =
          kind === 'answer'
            ? 'Synthetic saved answer body.'
            : 'Synthetic summary heading';
        const selection =
          kind === 'answer'
            ? await seedAnswer(database, body)
            : (await seedRecordsReading(database),
              {
                memoryId: 'generated-report:reading-summary-turn',
                sessionId: 'reading-session',
              });
        const storage = createConversationArtifactStorage(database);
        await storage.createSession(
          'unrelated-synthetic-session',
          await storage.currentGeneration(),
        );
        const { owner, load, admitted } = bookmarkLoader(database, kind);
        const app = captureDisplayTransitions();
        const monitor = monitorDisplayCommits();
        const frames: boolean[] = [];
        try {
          const view = await render(
            <SavedMemoryDetail
              memoryId={selection.memoryId}
              ownership={detailRoute()}
              selectedOwner={owner}
              load={load}
            />,
            { wrapper: monitor.wrapper },
          );
          try {
            const original = await screen.findByText(body);
            const visible = () =>
              screen.queryByText(body) === original &&
              !screen.queryByText('기억을 불러오는 중이에요.');
            monitor.watch(() => frames.push(visible()));
            await act(async () => app.move('inactive'));
            await act(async () => app.move('background'));
            expect(visible()).toBe(true);
            expect(load).toHaveBeenCalledTimes(1);
            await act(async () => app.move('active'));
            expect(visible()).toBe(true);
            expect(load).toHaveBeenCalledTimes(1);
            await act(async () => app.move('background'));
            await act(async () => {
              await storage.deleteSession('unrelated-synthetic-session');
              await Promise.all(admitted);
            });
            // Identity-only pins cannot prove a body after a changed catalog.
            // Withdraw it until the current original is admitted on foreground.
            expect(screen.queryByText(body)).toBeNull();
            expect(load).toHaveBeenCalledTimes(2);
            expect(frames).toContain(false);
            monitor.stop();
            await act(async () => app.move('active'));
            expect(await screen.findByText(body)).toBeTruthy();
            expect(screen.queryByText('기억을 불러오는 중이에요.')).toBeNull();
            await act(async () => app.move('background'));
            await act(async () => {
              await storage.deleteSession(selection.sessionId);
              await Promise.all(admitted);
            });
            expect(screen.queryByText(body)).toBeNull();
            await act(async () => app.move('active'));
            expect(screen.queryByText(body)).toBeNull();
            expect(load).toHaveBeenCalledTimes(3);
          } finally {
            monitor.stop();
            await view.unmount();
          }
        } finally {
          app.restore();
        }
      },
      { file: true },
    );
  },
);

test('a selected answer is not retained when another database has its same ID', async () => {
  await withMigratedDatabase(
    async ({ database: firstSqlite }) => {
      await withMigratedDatabase(
        async ({ database: secondSqlite }) => {
          const first = guardedNativeDatabase(firstSqlite);
          const second = guardedNativeDatabase(secondSqlite);
          const old = 'Synthetic previous database body.';
          const replacement = 'Synthetic replacement database body.';
          const selection = await seedAnswer(first, old);
          await seedAnswer(second, replacement);
          mockManualHistoryScreenOwner(first, createRecordRepository(first));
          const app = captureDisplayTransitions();
          const { owner, load } = bookmarkLoader(first, 'answer');
          const ownership = detailRoute();
          const jsx = () => (
            <SavedMemoryDetail
              memoryId={selection.memoryId}
              ownership={ownership}
              selectedOwner={owner}
              load={load}
            />
          );
          const view = await render(jsx());
          try {
            await screen.findByText(old);
            await act(async () => app.move('background'));
            mockManualHistoryScreenOwner(
              second,
              createRecordRepository(second),
            );
            await view.rerender(jsx());
            expect(screen.queryByText(old)).toBeNull();
            expect(screen.queryByText(replacement)).toBeNull();
            await act(async () => app.move('active'));
            expect(screen.queryByText(old)).toBeNull();
            expect(screen.queryByText(replacement)).toBeNull();
            expect(load).toHaveBeenCalledTimes(1);
          } finally {
            await view.unmount();
            app.restore();
          }
        },
        { file: true },
      );
    },
    { file: true },
  );
});
