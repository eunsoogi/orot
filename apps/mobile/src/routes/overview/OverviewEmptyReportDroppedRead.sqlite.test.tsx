import '../../../test-support/mocks/conversationExecution';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { t } from '../../i18n';
import * as possibilityOwnership from './overviewPossibilityOwnership';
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
const possibilityFailed = t('overview.widget.possibility.error');

/** #3260: an attached conversation with no saved report. A read that its
 * own operation still owns but whose selection check fails after the
 * database opened used to leave the card on loading with nothing left to
 * settle it. It now ends in a failed read whose reload reads again and shows
 * the empty state. */
test('Disease Possibility with no saved report leaves loading after a dropped read', async () => {
  installProtection(true);
  const fixture = await healthContextFixture();
  const data = await openFixture(fixture);
  const { send, generate } = stockSender(fixture);
  const store = data.newStore();
  await store.attachExisting('selected', 0, now);
  let drop = true;
  const actual = possibilityOwnership.ownsOverviewPossibilitySelection;
  jest
    .spyOn(possibilityOwnership, 'ownsOverviewPossibilitySelection')
    .mockImplementation((...args) => !drop && actual(...args));
  const view = await render(<data.Screen store={store} send={send} />);
  try {
    expect(await screen.findByText(possibilityFailed)).toBeVisible();
    expect(screen.queryByText(possibilityLoading)).toBeNull();
    drop = false;
    await fireEvent.press(screen.getByTestId('overview-possibility-reload'));
    expect(await screen.findByText(possibilityEmpty)).toBeVisible();
    expect(screen.queryByText(possibilityLoading)).toBeNull();
    expect(generate).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    fixture.close();
  }
});
