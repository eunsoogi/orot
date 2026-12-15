import '../../../test-support/mocks/conversationExecution';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import { spyValidation } from './testSupport/savedReportDisplayScene';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewHealthSummaryFixture } from './testSupport/overviewHealthSummaryFixture';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

const body = 'health-summary-card';
const phase = AppState.currentState;
let restoreScene: (() => void) | undefined;
beforeEach(() => {
  restoreScene = installOverviewNativeSceneFixture().restore;
});
afterEach(() => {
  restoreScene?.();
  AppState.currentState = phase;
});

/** QA order for the Summary: model A saves live, model B's conversation
 * saves a later Summary, then the user returns to A's conversation, whose
 * live widget still holds A's own Summary. It shows B's, the latest, read
 * as saved. (The stock fixture runs one Summary, so B's is a later saved
 * turn with the same body in B's conversation; the read owner tells them
 * apart.) */
test('A saves, B saves, returning to A shows the latest Summary', async () => {
  AppState.currentState = 'active';
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => true,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe: () => () => {},
  });
  const f = await overviewHealthSummaryFixture();
  const a = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  const props = {
    active: true,
    store: a,
    services: f.services,
    openStorage: async () =>
      createOverviewHealthSummaryStorage(
        f.database,
        f.artifactStorage,
        owner => owner === f.database,
      ),
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  const validation = spyValidation();
  const reads = jest.spyOn(f.artifactStorage, 'readSessionPresentationMany');
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await a.synchronizeModel();
    view = await render(<Mounted {...props} />);
    const create = 'overview-artifact-health-summary-create';
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    expect(await screen.findByTestId(body)).toBeVisible();
    const snapshot = a.getSnapshot();
    const session = snapshot.sessions.find(s => s.id === snapshot.activeId)!;
    const own = session.messages.find(message => message.healthSummary)!;
    // A's widget holds its own live Summary, with no saved revision yet.
    expect(own.retainedTurnId).toBeTruthy();
    const persisted = await f.artifactStorage.read(own.retainedTurnId!);
    if (!persisted?.healthSummary) throw Error('Missing saved typed Summary');
    await view.unmount();
    view = undefined;

    const generation = await f.artifactStorage.currentGeneration();
    await f.artifactStorage.createSession('synthetic-b', generation);
    const turn = {
      id: 'synthetic-b-summary',
      sessionId: 'synthetic-b',
      sessionVersion: 0,
      question: persisted.question,
      createdAt: '2099-01-01T00:00:00.000Z',
    };
    await f.artifactStorage.startRequest(turn);
    await f.artifactStorage.append({ ...persisted, ...turn });

    validation.reset();
    reads.mockClear();
    view = await render(<Mounted {...props} />);
    expect(await screen.findByTestId(body)).toBeVisible();
    await waitFor(() =>
      expect(reads.mock.calls.map(call => call[0])).toContain('synthetic-b'),
    );
    expect(reads.mock.calls.map(call => call[0])).not.toContain(
      a.savedReportLease(snapshot.activeId)!.id,
    );
    // Hiding B's conversation shows A's Summary; an undo shows B's again,
    // without reopening.
    let version = -1;
    reads.mockClear();
    await act(async () => {
      version = (await f.artifactStorage.hideSession('synthetic-b', 0)) ?? -1;
    });
    const ownLease = a.savedReportLease(snapshot.activeId)!.id;
    await waitFor(() =>
      expect(reads.mock.calls.map(call => call[0])).toContain(ownLease),
    );
    expect(await screen.findByTestId(body)).toBeVisible();
    reads.mockClear();
    await act(async () => {
      await f.artifactStorage.undoHiddenSession('synthetic-b', version);
    });
    await waitFor(() =>
      expect(reads.mock.calls.map(call => call[0])).toEqual(['synthetic-b']),
    );
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(validation.calls()).toEqual([0, 0, 0]);
  } finally {
    await view?.unmount();
    a.dispose();
    validation.restore();
    reads.mockRestore();
    f.close();
  }
});
