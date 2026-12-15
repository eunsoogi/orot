import '../../../test-support/mocks/conversationExecution';
import { registerOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useLayoutEffect } from 'react';
import { AppState } from 'react-native';
import { t } from '../../i18n';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import { useOverviewHealthSummaryArtifact } from './useOverviewHealthSummaryArtifact';
import { installProtection } from './testSupport/overviewPossibilityFixture';
import {
  frameProbe,
  notifyUnrelatedDeletion,
  refreshHold,
} from './testSupport/overviewRefreshHold';

registerOverviewNativeSceneFixture();

const card = 'health-summary-card';
const create = 'overview-artifact-health-summary-create';
const loading = t('overview.widget.summary.loading');
const replaced = 'Synthetic replaced section';
const hidden = { includeHiddenElements: true };

/** #3172: a shown Summary stays through a re-read; only a clear, a deletion
 * or the read's own result removes it, and only generation spins. */
test('Health Summary keeps the shown report while it reads again', async () => {
  const f = await overviewHealthSummaryFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection(true);
  const read = refreshHold();
  const generation = refreshHold();
  let replace = false;
  const openStorage = jest.fn(async () => {
    await read.wait();
    return f.artifactStorage;
  });
  const runner = f.synthesize.getMockImplementation()!;
  f.synthesize.mockImplementation(async (...args) => {
    await generation.wait();
    const outcome = await runner(...args);
    // A later generation saves a report with another section title.
    type Sections = {
      result?: { value?: { hypotheses?: { title: string }[] } };
    };
    if (replace)
      for (const section of (outcome as Sections).result?.value?.hypotheses ??
        [])
        section.title = replaced;
    return outcome;
  });
  // Every committed frame of a re-read keeps the report and shows no loading
  // caption and no spinner.
  const frames = frameProbe({
    mounted: () => !!screen.queryByTestId(card, hidden),
    'no loading caption': () => !screen.queryByText(loading, hidden),
    'no spinner': () => !screen.queryAllByTestId(/-progress$/u, hidden).length,
  });
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  function Card() {
    const view = useOverviewHealthSummaryArtifact({
      active: true,
      store,
      services: f.services,
      openStorage,
      onOpenSource: jest.fn(),
      onLinkError: jest.fn(),
    });
    useLayoutEffect(() => frames.check());
    return view ?? null;
  }
  const generate = async () => {
    let pressed: Promise<unknown> | undefined;
    await act(async () => {
      pressed = fireEvent.press(screen.getByTestId(create));
      while (f.synthesize.mock.calls.length === calls)
        await new Promise(resolve => setTimeout(resolve, 0));
    });
    // Wrapped, so awaiting this helper does not await the generation.
    return { pressed };
  };
  let calls = 0;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await store.synchronizeModel();
    view = await render(<Card />);
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());

    // Generation alone spins and locks the button against a second run.
    // The press resolves with the generation, so it is not awaited at once.
    generation.hold();
    const { pressed } = await generate();
    expect(screen.getByTestId(create).props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    const repeated = fireEvent.press(screen.getByTestId(create));
    await act(async () => generation.release());
    await act(async () => {
      await Promise.all([pressed, repeated]);
    });
    expect(await screen.findByTestId(card)).toBeVisible();
    expect(f.synthesize).toHaveBeenCalledTimes(1);

    // An unrelated source deletion keeps the same report without a read.
    const shown = screen.getByTestId(card);
    const settled = openStorage.mock.calls.length;
    await act(async () => notifyUnrelatedDeletion());
    expect(screen.getByTestId(card)).toBe(shown);

    // Overlapping re-reads keep the same mounted report in every frame,
    // without a spinner or a lock.
    read.hold();
    frames.start();
    await act(async () => notifyConversationVisibilityChanged());
    await act(async () => notifyConversationVisibilityChanged());
    await waitFor(() =>
      expect(openStorage.mock.calls.length).toBeGreaterThan(settled),
    );
    expect(screen.getByTestId(card)).toBe(shown);
    expect(screen.getByTestId(create)).not.toBeBusy();
    expect(screen.getByTestId(create)).toBeEnabled();
    await act(async () => read.release());
    await waitFor(() => expect(screen.getByTestId(card)).toBe(shown));
    expect(frames.stop()).toEqual([]);

    // A re-read after a new generation replaces the body with the new one.
    read.hold();
    replace = true;
    calls = f.synthesize.mock.calls.length;
    await act(async () => {
      await (
        await generate()
      ).pressed;
    });
    expect(screen.queryByText(replaced)).toBeNull();
    expect(screen.getByTestId(card)).toBeVisible();
    await act(async () => read.release());
    expect(await screen.findByText(replaced)).toBeVisible();

    // A local data clear removes it at once, before any read settles.
    read.hold();
    await act(async () => notifyConversationVisibilityChanged());
    await act(async () => notifyLocalDataCleared());
    expect(screen.queryByTestId(card)).toBeNull();
    await act(async () => read.release());
    expect(await screen.findByTestId(card)).toBeVisible();

    // Hiding a conversation removes it at once, before any read settles.
    read.hold();
    await act(async () =>
      notifyConversationVisibilityChanged(undefined, 'hidden'),
    );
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
