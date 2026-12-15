import '../../../test-support/mocks/conversationExecution';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { healthContextFixture } from '../../aiFeatures/integration/testSupport/healthContextPersistenceFixture';
import { t } from '../../i18n';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import * as summaryRead from './overviewHealthSummaryRead';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import * as possibilityOwnership from './overviewPossibilityOwnership';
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
const possibilityFailed = t('overview.widget.possibility.error');

function Summary(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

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

test('Health Record Summary leaves loading when opening fails as the selection drops', async () => {
  installProtection(true);
  const f = await overviewHealthSummaryFixture();
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  await store.synchronizeModel();
  let drop = false;
  const actual = summaryRead.ownsOverviewHealthSummarySelection;
  jest
    .spyOn(summaryRead, 'ownsOverviewHealthSummarySelection')
    .mockImplementation((...args) => !drop && actual(...args));
  const openStorage = jest.fn(async () => {
    if (openStorage.mock.calls.length > 1) return f.openStorage();
    drop = true;
    throw new Error('synthetic open failure');
  });
  const view = await render(
    <Summary
      active
      store={store}
      services={f.services}
      openStorage={openStorage}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  try {
    await waitFor(() => expect(openStorage).toHaveBeenCalled());
    const retry = await screen.findByTestId(
      'overview-artifact-health-summary-retry',
    );
    expect(screen.getByText(t('overview.widget.summary.error'))).toBeVisible();
    expect(screen.queryByText(t('overview.widget.summary.loading'))).toBeNull();
    drop = false;
    await fireEvent.press(retry);
    expect(
      await screen.findByText(t('overview.widget.summary.empty')),
    ).toBeVisible();
    expect(f.synthesize).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});
