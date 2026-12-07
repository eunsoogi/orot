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
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { refreshHold } from './testSupport/overviewRefreshHold';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const create = 'overview-create-possibility';
const loading = '저장한 질병 가능성 보고서를 확인하고 있어요.';

/** #3172: a shown report stays through a re-read; only a clear, a deletion
 * or the read's own result removes it, and only generation spins. */
test('Possibility keeps the shown report while it reads again', async () => {
  const fixture = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, Screen, database, openDatabase } =
    await openFixture(fixture);
  const { send } = stockSender(fixture);
  const read = refreshHold();
  const generation = refreshHold();
  const held = jest.fn(async (...args: Parameters<typeof send>) => {
    await generation.wait();
    return send(...args);
  });
  openDatabase.mockImplementation(async () => {
    await read.wait();
    return database;
  });
  const store = newStore();
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    ({ unmount } = await render(<Screen store={store} send={held} />));
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());

    // Generation alone spins and locks the button against a second run.
    generation.hold();
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() => expect(held).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId(create)).toBeBusy();
    await fireEvent.press(screen.getByTestId(create));
    await act(async () => generation.release());
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(held).toHaveBeenCalledTimes(1);

    // A re-read keeps the shown report, without a spinner or a lock.
    read.hold();
    const reads = openDatabase.mock.calls.length;
    await act(async () => notifyConversationVisibilityChanged());
    await waitFor(() =>
      expect(openDatabase.mock.calls.length).toBeGreaterThan(reads),
    );
    expect(screen.getByText(answer.observations)).toBeVisible();
    expect(screen.queryByText(loading)).toBeNull();
    expect(screen.getByTestId(create)).not.toBeBusy();
    expect(screen.getByTestId(create)).toBeEnabled();
    await act(async () => read.release());
    await waitFor(() =>
      expect(screen.getByText(answer.observations)).toBeVisible(),
    );

    // A local data clear removes it at once, before any read settles.
    read.hold();
    await act(async () => notifyConversationVisibilityChanged());
    await act(async () => notifyLocalDataCleared());
    expect(screen.queryByText(answer.observations)).toBeNull();
    await act(async () => read.release());
    expect(await screen.findByText(answer.observations)).toBeVisible();

    // A re-read whose result withdrew the report removes it when it settles.
    read.hold();
    await act(async () => notifyConversationVisibilityChanged());
    expect(screen.getByText(answer.observations)).toBeVisible();
    await database.execute('DELETE FROM conversation_artifacts');
    await act(async () => read.release());
    await waitFor(() =>
      expect(screen.queryByText(answer.observations)).toBeNull(),
    );
  } finally {
    await act(async () => read.release());
    await act(async () => generation.release());
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    fixture.close();
  }
});
