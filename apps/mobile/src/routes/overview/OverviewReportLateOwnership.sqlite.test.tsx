import '../../../test-support/mocks/conversationExecution';
import { act, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { t } from '../../i18n';
import type { NavigationRouteOwnership } from '../../navigation/navigationRouteContracts';
import {
  installProtection,
  now,
  openFixture,
  stockSender,
} from './testSupport/overviewPossibilityFixture';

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
