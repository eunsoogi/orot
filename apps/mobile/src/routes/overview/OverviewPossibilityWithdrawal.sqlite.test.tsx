import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { notifyLocalSourceDeleted } from '../../storage/localDataClearEvents';
import { protectedDatabaseOwnerIdentity } from '../../storage/protectedReadEpoch';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const deletedCopy =
  '분석에 사용한 기록이 삭제되어 이 결과를 더 이상 표시하지 않아요.';
const hiddenCopy = '이 분석이 나온 대화가 숨겨져 결과를 표시하지 않아요.';
test.each(['deleted', 'foreign', 'unknown', 'cancelled'] as const)(
  'classifies only the same mounted owner and confirmed deletion: %s',
  async mode => {
    const f = await healthContextFixture();
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    installProtection();
    const { newStore, Screen, storage, database } = await openFixture(f);
    const store = newStore();
    const { send, generate } = stockSender(f);
    let unmount: (() => Promise<void>) | undefined;
    try {
      await store.attachExisting('selected', 0, now);
      ({ unmount } = await render(<Screen store={store} send={send} />));
      await fireEvent.press(
        await screen.findByTestId('overview-create-possibility'),
      );
      await screen.findByText(answer.observations);
      const saved = (await storage.list('selected')).items[0];
      if (!saved) throw new Error('Missing exact saved result');
      const protectedOwner = protectedDatabaseOwnerIdentity(database);
      expect(protectedOwner).toBeDefined();
      await act(async () => {
        try {
          await database.transaction(async tx => {
            await tx.execute(
              'DELETE FROM conversation_artifacts WHERE id = ?',
              [saved.id],
            );
            if (mode === 'cancelled') throw new Error('rollback fixture');
          });
        } catch (error) {
          if (mode !== 'cancelled') throw error;
          return;
        }
        notifyLocalSourceDeleted('local', undefined, {
          databaseOwner: mode === 'foreign' ? {} : protectedOwner,
          ...(mode === 'unknown'
            ? {}
            : { artifactIds: new Set([saved.id]), summaryIds: new Set() }),
        });
      });
      if (mode === 'foreign') {
        // A foreign receipt cannot speak for this local fixture's write.
        expect(screen.getByText(answer.observations)).toBeVisible();
        expect(screen.queryByText(deletedCopy)).toBeNull();
        // A later unscoped local event still conservatively rechecks the row.
        await act(async () => notifyLocalSourceDeleted());
      }
      if (mode === 'deleted') {
        expect(await screen.findByText(deletedCopy)).toBeVisible();
        expect(screen.getAllByText(deletedCopy)).toHaveLength(1);
        expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
      } else if (mode === 'cancelled') {
        expect(screen.getByText(answer.observations)).toBeVisible();
      } else {
        await waitFor(() =>
          expect(screen.queryByText(answer.observations)).toBeNull(),
        );
      }
      if (mode !== 'deleted')
        expect(screen.queryByText(deletedCopy)).toBeNull();
      expect(screen.queryByText(hiddenCopy)).toBeNull();
      expect(generate).toHaveBeenCalledTimes(1);
    } finally {
      await unmount?.();
      store.dispose();
      AppState.currentState = previous;
      f.close();
    }
  },
);

test('a committed hidden source session explains verified absence until undo, not another session', async () => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, storage, continuous } = await openFixture(f);
  const writer = newStore();
  const viewer = newStore();
  const { send } = stockSender(f);
  let unmount: (() => Promise<void>) | undefined;
  try {
    const writerId = await writer.attachExisting('selected', 0, now);
    if (writerId === undefined) throw new Error('Missing synthetic writer');
    ({ unmount } = await render(<Screen store={writer} send={send} />));
    await fireEvent.press(
      await screen.findByTestId('overview-create-possibility'),
    );
    await screen.findByText(answer.observations);
    await unmount();
    unmount = undefined;
    const generation = await storage.currentGeneration();
    await storage.createSession('separate-viewer', generation);
    continuous.id = 'separate-viewer';
    await viewer.attachExisting('separate-viewer', 0, now);
    ({ unmount } = await render(<Screen store={viewer} send={send} />));
    expect(await screen.findByText(answer.observations)).toBeVisible();
    const lease = writer.savedReportLease(writerId);
    if (!lease) throw new Error('Missing exact synthetic writer lease');
    let hidden: number | null = null;
    await act(async () => {
      hidden = await storage.hideSession(lease.id, lease.version);
    });
    expect(await screen.findByText(hiddenCopy)).toBeVisible();
    expect(screen.getAllByText(hiddenCopy)).toHaveLength(1);
    expect(screen.queryByTestId('overview-possibility-reload')).toBeNull();
    await act(async () => {
      if (hidden === null) throw new Error('Hide did not commit');
      await storage.undoHiddenSession(lease.id, hidden);
    });
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(screen.queryByText(hiddenCopy)).toBeNull();
    expect(screen.queryByText(deletedCopy)).toBeNull();
  } finally {
    await unmount?.();
    writer.dispose();
    viewer.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
