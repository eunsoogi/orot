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

/** #3260 (QA on #3281): the selection check can fail after the database
 * opened, while the SQLite read runs, or together with a failed open. A read
 * that its own operation still owns must still end in the failed-read state,
 * and its reload must then settle empty. */
async function possibilityDroppedLate(
  arrange: (
    data: Awaited<ReturnType<typeof openFixture>>,
    fixture: Awaited<ReturnType<typeof healthContextFixture>>,
    dropNow: () => void,
  ) => void,
) {
  installProtection(true);
  const fixture = await healthContextFixture();
  const data = await openFixture(fixture);
  const { send, generate } = stockSender(fixture);
  const store = data.newStore();
  await store.attachExisting('selected', 0, now);
  let drop = false;
  const actual = possibilityOwnership.ownsOverviewPossibilitySelection;
  jest
    .spyOn(possibilityOwnership, 'ownsOverviewPossibilitySelection')
    .mockImplementation((...args) => !drop && actual(...args));
  let armed = true;
  arrange(data, fixture, () => {
    if (armed) drop = true;
    armed = false;
  });
  const view = await render(<data.Screen store={store} send={send} />);
  try {
    expect(await screen.findByText(possibilityFailed)).toBeVisible();
    expect(screen.queryByText(possibilityLoading)).toBeNull();
    drop = false;
    await fireEvent.press(screen.getByTestId('overview-possibility-reload'));
    expect(await screen.findByText(possibilityEmpty)).toBeVisible();
    expect(generate).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    fixture.close();
  }
}

test('Disease Possibility leaves loading when the selection drops during the SQLite read', async () => {
  await possibilityDroppedLate((_data, fixture, dropNow) => {
    const transaction = fixture.database.transaction.bind(fixture.database);
    jest
      .spyOn(fixture.database, 'transaction')
      .mockImplementation(async operation => {
        dropNow();
        return transaction(operation);
      });
  });
});

test('Disease Possibility leaves loading when opening fails as the selection drops', async () => {
  await possibilityDroppedLate((data, _fixture, dropNow) => {
    data.openDatabase.mockImplementationOnce(async () => {
      dropNow();
      throw new Error('synthetic open failure');
    });
  });
});
