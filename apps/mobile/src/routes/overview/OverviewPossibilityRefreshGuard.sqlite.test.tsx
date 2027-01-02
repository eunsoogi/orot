import '../../../test-support/mocks/conversationExecution';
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
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { answer } from '../../ragConversation/testSupport/structuredPossibilityReportFixture';
import { notifyConversationVisibilityChanged } from '../../storage/conversationVisibilityEvents';
import { OverviewPossibilityArtifact } from './OverviewPossibilityArtifact';
import { useOverviewPossibilityArtifact } from './useOverviewPossibilityArtifact';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import { refreshHold } from './testSupport/overviewRefreshHold';

registerOverviewNativeSceneFixture();

const create = 'overview-create-possibility';

const owner = (retained: boolean): NavigationRouteOwnership => ({
  isCurrent: () => retained,
  isRetained: () => retained,
  subscribe: () => () => {},
});

type Artifact = ReturnType<typeof useOverviewPossibilityArtifact>;

/** Shows a generated report, then holds the next database read. */
async function showThenHold() {
  const fixture = await healthContextFixture();
  const previous = AppState.currentState;
  AppState.currentState = 'active';
  installProtection();
  const { newStore, database, openDatabase } = await openFixture(fixture);
  const { send } = stockSender(fixture);
  const read = refreshHold();
  openDatabase.mockImplementation(async () => {
    await read.wait();
    return database;
  });
  const store = newStore();
  const flags = { database: true, route: true };
  const frames: Array<{ state: string; retained: boolean }> = [];
  const inputs = {
    store,
    active: true,
    openDatabase,
    isCurrentDatabase: (candidate: unknown) =>
      flags.database && candidate === database,
    isCurrent: () => flags.route,
    send,
  };
  let latest: Artifact | undefined;
  function Card({ ownership }: { ownership?: NavigationRouteOwnership }) {
    const artifact = useOverviewPossibilityArtifact({ ...inputs, ownership });
    latest = artifact;
    frames.push({
      state: artifact.state,
      retained: !!artifact.retainedPresentationCurrent?.(),
    });
    return <OverviewPossibilityArtifact artifact={artifact} />;
  }
  await store.attachExisting('selected', 0, now);
  const live = owner(true);
  const view = await render(<Card ownership={live} />);
  await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
  await fireEvent.press(screen.getByTestId(create));
  expect(await screen.findByText(answer.observations)).toBeVisible();
  read.hold();
  const close = async () => {
    await act(async () => read.release());
    await view.unmount();
    store.dispose();
    AppState.currentState = previous;
    fixture.close();
  };
  const latestArtifact = () => latest;
  return { Card, live, view, read, flags, frames, close, latestArtifact };
}

/** #3172: a kept report passes the same owner, route and database checks as
 * a settled one, and a deletion removes it at once. */
describe('Possibility re-read guard', () => {
  test('a replaced database revokes the kept report', async () => {
    const shown = await showThenHold();
    try {
      await act(async () => notifyConversationVisibilityChanged());
      expect(screen.getByText(answer.observations)).toBeVisible();
      shown.flags.database = false;
      expect(shown.latestArtifact()?.retainedPresentationCurrent?.()).toBe(
        false,
      );
      await act(async () => shown.read.release());
      await waitFor(() =>
        expect(screen.queryByText(answer.observations)).toBeNull(),
      );
      expect(shown.latestArtifact()?.retainedPresentationCurrent?.()).toBe(
        false,
      );
    } finally {
      await shown.close();
    }
  });

  test('a route that is no longer current revokes the kept report', async () => {
    const shown = await showThenHold();
    try {
      await act(async () => notifyConversationVisibilityChanged());
      expect(screen.getByText(answer.observations)).toBeVisible();
      shown.flags.route = false;
      // The same route owner renders again with its route no longer current.
      await shown.view.rerender(<shown.Card ownership={shown.live} />);
      expect(shown.latestArtifact()?.retainedPresentationCurrent?.()).toBe(
        false,
      );
      expect(screen.queryByText(answer.observations)).toBeNull();
    } finally {
      await shown.close();
    }
  });

  test('a retired data owner never renders the kept report', async () => {
    const shown = await showThenHold();
    try {
      await act(async () => notifyConversationVisibilityChanged());
      expect(screen.getByText(answer.observations)).toBeVisible();
      shown.frames.length = 0;
      await shown.view.rerender(<shown.Card ownership={owner(false)} />);
      expect(shown.frames.length).toBeGreaterThan(0);
      expect(shown.frames.some(f => f.retained || f.state === 'ready')).toBe(
        false,
      );
      expect(screen.queryByText(answer.observations)).toBeNull();
    } finally {
      await shown.close();
    }
  });

  test('deleting a conversation removes the report before the read settles', async () => {
    const shown = await showThenHold();
    try {
      await act(async () =>
        notifyConversationVisibilityChanged('selected', 'deleted'),
      );
      expect(screen.queryByText(answer.observations)).toBeNull();
    } finally {
      await shown.close();
    }
  });
});
