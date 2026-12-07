import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';
import { installProtection } from './testSupport/overviewPossibilityFixture';
import { refreshHold } from './testSupport/overviewRefreshHold';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const card = 'health-summary-card';
const create = 'overview-artifact-health-summary-create';
const loading = t('overview.artifact.loading');

/** #3172: a shown Summary stays through a re-read; only a clear, a deletion
 * or the read's own result removes it, and only generation spins. */
test('Health Summary keeps the shown report while it reads again', async () => {
  const f = await overviewHealthSummaryFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection(true);
  const read = refreshHold();
  const generation = refreshHold();
  const openStorage = jest.fn(async () => {
    await read.wait();
    return f.artifactStorage;
  });
  const runner = f.synthesize.getMockImplementation()!;
  f.synthesize.mockImplementation(async (...args) => {
    await generation.wait();
    return runner(...args);
  });
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  function Card() {
    return (
      useOverviewHealthSummaryArtifact({
        active: true,
        store,
        services: f.services,
        openStorage,
        onOpenSource: jest.fn(),
        onLinkError: jest.fn(),
      }) ?? null
    );
  }
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await store.synchronizeModel();
    view = await render(<Card />);
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());

    // Generation alone spins and locks the button against a second run.
    // The press resolves with the generation, so it is not awaited here.
    generation.hold();
    let pressed: Promise<unknown> | undefined;
    await act(async () => {
      pressed = fireEvent.press(screen.getByTestId(create));
      while (!f.synthesize.mock.calls.length)
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    expect(screen.getByTestId(create)).toBeBusy();
    const repeated = fireEvent.press(screen.getByTestId(create));
    await act(async () => generation.release());
    await act(async () => {
      await Promise.all([pressed, repeated]);
    });
    expect(await screen.findByTestId(card)).toBeVisible();
    expect(f.synthesize).toHaveBeenCalledTimes(1);

    // A re-read keeps the shown report, without a spinner or a lock.
    read.hold();
    const reads = openStorage.mock.calls.length;
    await act(async () => notifyConversationVisibilityChanged());
    await waitFor(() =>
      expect(openStorage.mock.calls.length).toBeGreaterThan(reads),
    );
    expect(screen.getByTestId(card)).toBeVisible();
    expect(screen.queryByText(loading)).toBeNull();
    expect(screen.getByTestId(create)).not.toBeBusy();
    expect(screen.getByTestId(create)).toBeEnabled();
    await act(async () => read.release());
    await waitFor(() => expect(screen.getByTestId(card)).toBeVisible());

    // A local data clear removes it at once, before any read settles.
    read.hold();
    await act(async () => notifyConversationVisibilityChanged());
    await act(async () => notifyLocalDataCleared());
    expect(screen.queryByTestId(card)).toBeNull();
    await act(async () => read.release());
    expect(await screen.findByTestId(card)).toBeVisible();

    // A re-read whose result withdrew the report removes it when it settles.
    read.hold();
    await act(async () => notifyConversationVisibilityChanged());
    expect(screen.getByTestId(card)).toBeVisible();
    await f.database.execute('DELETE FROM symptom_summary_runs');
    await act(async () => read.release());
    await waitFor(() => expect(screen.queryByTestId(card)).toBeNull());
  } finally {
    await act(async () => read.release());
    await act(async () => generation.release());
    await view?.unmount();
    store.dispose();
    AppState.currentState = previous;
    f.close();
  }
});
