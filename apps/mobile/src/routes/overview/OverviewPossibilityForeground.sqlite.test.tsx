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
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { captureOverviewAppState } from './testSupport/overviewHeartForegroundFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

jest.mock('../../ragConversation/conversationExecutionNative');

test('the selected typed Possibility body reuses its guarded read after ordinary foreground return', async () => {
  const f = await healthContextFixture();
  const originalPhase = AppState.currentState;
  AppState.currentState = 'active';
  const app = captureOverviewAppState();
  const scene = installOverviewNativeSceneFixture();
  scene.status('pending');
  const protection = installProtection();
  const tx = jest.spyOn(f.database, 'transaction');
  const { newStore, Screen, openDatabase } = await openFixture(f);
  const { send, generate } = stockSender(f);
  const store = newStore();
  await store.attachExisting('selected', 0, now);
  const ownership = { isCurrent: () => true, subscribe: () => () => {} };
  const mounted = await render(
    <Screen store={store} send={send} ownership={ownership} />,
  );
  const hidden = { includeHiddenElements: true };

  try {
    expect(openDatabase).not.toHaveBeenCalled();
    expect(screen.queryByText(answer.observations, hidden)).toBeNull();
    await act(async () => scene.status('ready'));
    const create = screen.getByTestId('overview-create-possibility');
    await waitFor(() => expect(create).toBeEnabled());
    await fireEvent.press(create);
    const displayed = await screen.findByText(answer.observations);
    expect(displayed).toBeVisible();
    expect(generate).toHaveBeenCalledTimes(1);

    // Both the archive opener and the existing core SQL transaction runner
    // are observed. Counting only the opener could miss a reread via a held DB.
    const opened = openDatabase.mock.calls.length;
    const transactions = tx.mock.calls.length;
    const protectionChecks = protection.probe.mock.calls.length;
    expect(opened).toBeGreaterThan(0);
    expect(transactions).toBeGreaterThan(0);
    await act(async () => {
      scene.status('pending');
      app.move('background');
      protection.phase();
    });
    expect(screen.getByText(answer.observations, hidden)).toBe(displayed);
    expect(displayed).toBeVisible();

    await act(async () => {
      app.move('active');
      protection.phase();
    });
    expect(screen.getByText(answer.observations, hidden)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openDatabase).toHaveBeenCalledTimes(opened);
    await act(async () => scene.status('ready'));
    expect(await screen.findByText(answer.observations)).toBe(displayed);
    expect(displayed).toBeVisible();
    expect(openDatabase).toHaveBeenCalledTimes(opened);
    expect(tx).toHaveBeenCalledTimes(transactions);
    expect(generate).toHaveBeenCalledTimes(1);
    expect(protection.probe).toHaveBeenCalledTimes(protectionChecks);
    await act(async () => {
      scene.status('pending');
      app.move('background');
      protection.phase();
    });
    await act(async () => {
      app.move('active');
      scene.status('ready');
    });
    expect(screen.getByText(answer.observations)).toBe(displayed);
    expect(displayed).toBeVisible();
    await act(async () => protection.protect(false));
    expect(screen.queryByText(answer.observations, hidden)).toBeNull();
    expect(openDatabase).toHaveBeenCalledTimes(opened);
    expect(tx).toHaveBeenCalledTimes(transactions);
  } finally {
    await mounted.unmount();
    store.dispose();
    tx.mockRestore();
    scene.restore();
    app.restore();
    AppState.currentState = originalPhase;
    f.close();
  }
});
