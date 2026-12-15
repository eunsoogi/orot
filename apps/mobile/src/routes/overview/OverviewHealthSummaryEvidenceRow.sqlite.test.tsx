import '../../../test-support/mocks/conversationExecution';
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
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

const widget = 'overview-artifact-health-summary';
const create = `${widget}-create`;
const body = 'health-summary-card';

/** The exact saved summary gives its evidence an action outside the A2UI card. */
function expectEvidenceRow() {
  const inWidget = within(screen.getByTestId(widget));
  const card = inWidget.getByTestId(body);
  expect(within(card).queryByTestId('rag-conversation-sources')).toBeNull();
  expect(within(card).queryByTestId('report-evidence-labels')).toBeNull();
  expect(inWidget.getAllByTestId('conversation-a2ui-card')).toHaveLength(1);
  const row = inWidget.getByTestId('rag-conversation-sources');
  expect(
    within(row).getByTestId(`${widget}-section-0-citation-0`),
  ).toBeVisible();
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
