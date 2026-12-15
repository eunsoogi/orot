import '../../../test-support/mocks/conversationExecution';
import {
  act,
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
  useOverviewHealthSummaryArtifactState,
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

test('Health Record Summary with no saved report leaves loading after a dropped read', async () => {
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
    // The selection check fails while the read is in flight.
    drop = openStorage.mock.calls.length === 1;
    return f.openStorage();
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
    expect(
      screen.getByTestId('overview-artifact-health-summary-create'),
    ).toBeEnabled();
    expect(f.synthesize).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});

/** The display owner can read the saved Summary again at any time, not only
 * after a failed read; the re-read settles on the same empty state. */
test('Health Record Summary exposes a re-read that settles from the empty state', async () => {
  installProtection(true);
  const f = await overviewHealthSummaryFixture();
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  await store.synchronizeModel();
  const openStorage = jest.fn(f.openStorage);
  let reload: (() => void) | undefined;
  function State(props: OverviewHealthSummaryOwner) {
    const result = useOverviewHealthSummaryArtifactState(props);
    reload = result?.reload;
    return result?.view ?? null;
  }
  const view = await render(
    <State
      active
      store={store}
      services={f.services}
      openStorage={openStorage}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  try {
    const empty = t('overview.widget.summary.empty');
    expect(await screen.findByText(empty)).toBeVisible();
    const reads = openStorage.mock.calls.length;
    await act(async () => reload?.());
    await waitFor(() =>
      expect(openStorage.mock.calls.length).toBeGreaterThan(reads),
    );
    expect(await screen.findByText(empty)).toBeVisible();
    expect(screen.queryByText(t('overview.widget.summary.loading'))).toBeNull();
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});
