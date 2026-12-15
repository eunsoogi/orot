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
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { notifyLocalDataCleared } from '../../storage/localDataClearEvents';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import {
  frameProbe,
  notifyUnrelatedDeletion,
  refreshHold,
} from './testSupport/overviewRefreshHold';

jest.mock('../../ragConversation/conversationExecutionNative');
registerOverviewNativeSceneFixture();

const create = 'overview-create-possibility';
const loading = '저장한 질병 가능성 보고서를 확인하고 있어요.';
const failed = '저장한 질병 가능성 보고서를 불러오지 못했어요.';
const replaced = 'Synthetic replaced observation.';
const hidden = { includeHiddenElements: true };

/** #3172: a shown report stays through a re-read; only a clear, a deletion
 * or the read's own result removes it, and only generation spins. */
test('Possibility keeps the shown report while it reads again', async () => {
  const fixture = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, database, openDatabase } = await openFixture(fixture);
  const { send, generate } = stockSender(fixture);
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
  // Every committed frame of a re-read keeps the same report body and shows
  // no failure, no loading caption and no spinner.
  const frames = frameProbe({
    mounted: () => !!screen.queryByText(answer.observations, hidden),
    'no alert': () => !screen.queryAllByRole('alert', hidden).length,
    'no failure': () => !screen.queryByText(failed, hidden),
    'no loading caption': () => !screen.queryByText(loading, hidden),
    'no spinner': () => !screen.queryAllByTestId(/-progress$/u, hidden).length,
  });
  const store = newStore();
  const openCitation = jest.fn();
  // Stable inputs, as the route passes them: a new function each render
  // would read again on every render.
  const inputs = {
    active: true,
    isCurrent: () => true,
    openDatabase,
    isCurrentDatabase: (candidate: unknown) => candidate === database,
    store,
    send: held,
  };
  function Card() {
    const artifact = useOverviewPossibilityArtifact(inputs);
    useLayoutEffect(() => frames.check());
    return (
      <OverviewPossibilityArtifact
        artifact={artifact}
        onOpenCitation={openCitation}
      />
    );
  }
  let unmount: (() => Promise<void>) | undefined;
  try {
    await store.attachExisting('selected', 0, now);
    ({ unmount } = await render(<Card />));
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());

    // Generation alone spins and locks the button against a second run.
    generation.hold();
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() => expect(held).toHaveBeenCalledTimes(1));
    expect(screen.getByTestId(create).props.accessibilityState).toMatchObject({
      busy: true,
      disabled: true,
    });
    await fireEvent.press(screen.getByTestId(create));
    await act(async () => generation.release());
    expect(await screen.findByText(answer.observations)).toBeVisible();
    expect(held).toHaveBeenCalledTimes(1);

    // An unrelated source deletion keeps the same report.
    const shown = screen.getByText(answer.observations);
    const sourceId = 'generated-report-source-citation-0';
    const original = screen.getByTestId(sourceId);
    await fireEvent.press(original);
    expect(openCitation).toHaveBeenCalledTimes(1);
    const originalOpen = openCitation.mock.calls[0];
    openCitation.mockClear();
    await act(async () => notifyUnrelatedDeletion());
    expect(screen.getByText(answer.observations)).toBe(shown);

    // Overlapping re-reads keep the same mounted body in every frame,
    // without a failure, a spinner or a lock.
    read.hold();
    const reads = openDatabase.mock.calls.length;
    frames.start();
    await act(async () => notifyConversationVisibilityChanged());
    await act(async () => notifyConversationVisibilityChanged());
    await waitFor(() =>
      expect(openDatabase.mock.calls.length).toBeGreaterThan(reads),
    );
    expect(screen.getByText(answer.observations)).toBe(shown);
    expect(screen.getByTestId(create)).not.toBeBusy();
    expect(screen.getByTestId(create)).toBeEnabled();
    // Keep the body, not a source control from the retired original lease.
    expect(screen.queryByTestId(sourceId)).toBeNull();
    await fireEvent.press(original);
    expect(openCitation).not.toHaveBeenCalled();
    await act(async () => read.release());
    const renewedSource = await screen.findByTestId(sourceId);
    expect(screen.getByText(answer.observations)).toBe(shown);
    expect(frames.stop()).toEqual([]);
    expect(renewedSource).toBeEnabled();
    await fireEvent.press(renewedSource);
    expect(openCitation).toHaveBeenCalledTimes(1);
    expect(openCitation.mock.calls[0]).toEqual(originalOpen);

    // A re-read after a new generation replaces the body with the new one.
    const stock = await generate();
    generate.mockResolvedValueOnce(
      JSON.parse(
        JSON.stringify(stock).replaceAll(answer.observations, replaced),
      ),
    );
    read.hold();
    await fireEvent.press(screen.getByTestId(create));
    await waitFor(() => expect(held).toHaveBeenCalledTimes(2));
    await act(async () => {
      await held.mock.results.at(-1)!.value;
    });
    expect(screen.getByText(answer.observations)).toBeVisible();
    expect(screen.queryByText(replaced)).toBeNull();
    await act(async () => read.release());
    expect(await screen.findByText(replaced)).toBeVisible();
    expect(screen.queryByText(answer.observations)).toBeNull();

    // A local data clear removes it at once, before any read settles.
    read.hold();
    await act(async () => notifyConversationVisibilityChanged());
    await act(async () => notifyLocalDataCleared());
    expect(screen.queryByText(replaced)).toBeNull();
    await act(async () => read.release());
    expect(await screen.findByText(replaced)).toBeVisible();

    // A re-read whose result withdrew the report removes it when it settles.
    read.hold();
    await act(async () => notifyConversationVisibilityChanged());
    expect(screen.getByText(replaced)).toBeVisible();
    await database.execute('DELETE FROM conversation_artifacts');
    await act(async () => read.release());
    await waitFor(() => expect(screen.queryByText(replaced)).toBeNull());
  } finally {
    await act(async () => read.release());
    await act(async () => generation.release());
    await unmount?.();
    store.dispose();
    AppState.currentState = previous;
    fixture.close();
  }
});
