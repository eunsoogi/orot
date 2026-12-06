import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

const widget = 'overview-artifact-health-summary';
const create = `${widget}-create`;
const body = 'health-summary-card';

/** The saved summary's own evidence count is a Row inside the widget's A2UI
 * card, even though the saved source lists stay in storage. */
function expectEvidenceRow() {
  const inWidget = within(screen.getByTestId(widget));
  const rows = inWidget.getAllByTestId('conversation-a2ui-row');
  expect(rows).toHaveLength(1);
  // The summary reading layout keeps each count as one wrapping unit.
  expect(within(rows[0]!).getByText('뒷받침 근거 1개')).toBeVisible();
  expect(within(rows[0]!).getByText('반대 근거 0개')).toBeVisible();
  expect(inWidget.getAllByTestId('conversation-a2ui-card')).toHaveLength(1);
}

const phase = AppState.currentState;
let restoreOverviewScene: (() => void) | undefined;
beforeEach(() => {
  AppState.currentState = 'active';
  restoreOverviewScene = installOverviewNativeSceneFixture().restore;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  });
});
afterEach(() => {
  AppState.currentState = phase;
  restoreOverviewScene?.();
});

test('the saved Health Record Summary widget shows its evidence row on first display and after reopening', async () => {
  const f = await overviewHealthSummaryFixture();
  const options = f.services.conversationSessionOptions!;
  const store = createConversationSessions(options());
  await store.synchronizeModel();
  const props = {
    active: true,
    store,
    services: f.services,
    openStorage: f.openStorage,
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  const view = await render(<Mounted {...props} />);
  let reopened: ReturnType<typeof createConversationSessions> | undefined;
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId(body);
    expectEvidenceRow();
    // A new session store reads the same saved summary back from SQLite.
    reopened = createConversationSessions(options());
    await reopened.synchronizeModel();
    await view.rerender(<Mounted {...props} store={reopened} />);
    await screen.findByTestId(body);
    expectEvidenceRow();
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view.unmount();
    reopened?.dispose();
    store.dispose();
    f.close();
  }
});
