import '../../../test-support/mocks/conversationExecution';
import { act, render, screen, waitFor } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { t } from '../../i18n';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
  jest.restoreAllMocks();
});

const possibilityLoading = t('overview.widget.possibility.loading');
const possibilityEmpty = t('overview.widget.possibility.empty');

/** A route that mounts its widgets before it owns their data, then becomes
 * current (a cold start or a layout that settles after the first frame). */
function lateRoute() {
  let current = false;
  const listeners = new Set<() => void>();
  const ownership: NavigationRouteOwnership = {
    isCurrent: () => current,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  };
  const become = async () => {
    await act(async () => {
      current = true;
      listeners.forEach(listener => listener());
    });
  };
  return { ownership, become };
}

function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

/** #3260 (device, no saved data): a card mounted before its route owned the
 * data skipped its read, and nothing started it once the route owned it. */
test('Disease Possibility with no saved report settles empty once its route owns the data', async () => {
  installProtection(true);
  const fixture = await healthContextFixture();
  const data = await openFixture(fixture);
  const { send, generate } = stockSender(fixture);
  const store = data.newStore();
  await store.attachExisting('selected', 0, now);
  const route = lateRoute();
  const view = await render(
    <data.Screen store={store} send={send} ownership={route.ownership} />,
  );
  try {
    await route.become();
    expect(await screen.findByText(possibilityEmpty)).toBeVisible();
    expect(screen.queryByText(possibilityLoading)).toBeNull();
    expect(screen.getByTestId('overview-create-possibility')).toBeEnabled();
    expect(generate).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    fixture.close();
  }
});

test('Health Record Summary with no saved report settles empty once its route owns the data', async () => {
  installProtection(true);
  const f = await overviewHealthSummaryFixture();
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  await store.synchronizeModel();
  const route = lateRoute();
  const openStorage = jest.fn(f.openStorage);
  const view = await render(
    <Summary
      active
      ownership={route.ownership}
      store={store}
      services={f.services}
      openStorage={openStorage}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  try {
    await route.become();
    expect(
      await screen.findByText(t('overview.widget.summary.empty')),
    ).toBeVisible();
    expect(screen.queryByText(t('overview.widget.summary.loading'))).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByTestId('overview-artifact-health-summary-create'),
      ).toBeEnabled(),
    );
    expect(f.synthesize).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});
