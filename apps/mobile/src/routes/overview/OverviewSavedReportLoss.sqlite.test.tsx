import '../../../test-support/mocks/conversationExecution';
import {
  notifyLocalDataCleared,
  notifyLocalSourceDeleted,
} from '../../storage/localDataClearEvents';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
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
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

registerOverviewNativeSceneFixture();

/** Without per-write re-reads, real losses must arrive through the committed
 * deletion, clear and conversation visibility events that product paths emit. */
test.each([
  'report deleted',
  'local data cleared',
  'conversation deleted',
] as const)('a displayed saved Possibility is removed when %s', async mode => {
  const f = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, database, storage } = await openFixture(f);
  const { send, generate } = stockSender(f);
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    ({ unmount } = await render(<Screen store={store} send={send} />));
    await fireEvent.press(screen.getByTestId('overview-create-possibility'));
    expect(await screen.findByText(answer.observations)).toBeVisible();
    const { items } = await storage.list('selected');
    await act(async () => {
      if (mode === 'conversation deleted')
        await storage.removeOwnedSession('selected', 0);
      else {
        for (const { id } of items)
          await database.execute(
            'DELETE FROM conversation_artifacts WHERE id = ?',
            [id],
          );
        if (mode === 'report deleted') notifyLocalSourceDeleted();
        else notifyLocalDataCleared();
      }
    });
    await waitFor(() =>
      expect(screen.queryByText(answer.observations)).toBeNull(),
    );
    expect(generate).toHaveBeenCalledTimes(1);
  } finally {
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
