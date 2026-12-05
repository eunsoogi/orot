import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { overviewHealthSummaryFixture } from './overviewHealthSummaryFixture';
import { createOverviewHealthSummaryStorage } from './overviewHealthSummaryRead';
import {
  useOverviewHealthSummaryArtifact,
  type OverviewHealthSummaryOwner,
} from './useOverviewHealthSummaryArtifact';

jest.mock('../../ragConversation/conversationExecutionNative');

function Mounted(props: OverviewHealthSummaryOwner) {
  return useOverviewHealthSummaryArtifact(props) ?? null;
}

function protection() {
  const watchers = new Set<(event: ConversationExecutionEvent) => void>();
  let available = true;
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => available,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      watchers.add(listener);
      return () => watchers.delete(listener);
    },
  });
  return (next: boolean) => {
    available = next;
    for (const watch of watchers)
      watch({ kind: 'protectedData', available: next });
  };
}

const create = 'overview-artifact-health-summary-create';
const body = 'health-summary-card';

const phase = AppState.currentState;
test('Home discovers a protected saved Summary outside the attached history window', async () => {
  AppState.currentState = 'active';
  const protect = protection();
  const f = await overviewHealthSummaryFixture();
  const options = f.services.conversationSessionOptions!;
  const original = createConversationSessions(options());
  const reopened = createConversationSessions(options());
  const foreign = createConversationSessions(options());
  const props = {
    active: true,
    store: original,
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
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    await original.synchronizeModel();
    view = await render(<Mounted {...props} />);
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await fireEvent.press(screen.getByTestId(create));
    expect(await screen.findByTestId(body)).toBeVisible();
    const snapshot = original.getSnapshot();
    const session = snapshot.sessions.find(s => s.id === snapshot.activeId)!;
    const lease = original.savedReportLease(session.id)!;
    const summary = session.messages.find(message => message.healthSummary)!;
    const persisted = await f.artifactStorage.read(summary.retainedTurnId!);
    if (!persisted?.healthSummary) throw Error('Missing saved typed Summary');
    await view.unmount();
    view = undefined;

    const exactSavedText =
      summary.healthSummary!.analysis.hypotheses[0]!.summary;

    await f.repository.put('health_observation', {
      ...f.inside,
      id: 'synthetic-saved-summary-later',
      effectiveAt: '2026-10-02T00:00:00Z',
      recordedAt: '2026-10-02T00:00:00Z',
      ingestedAt: f.inside.ingestedAt,
    });
    for (let index = 0; index < 24; index++) {
      const turn = {
        id: 'synthetic-newer-' + index,
        sessionId: lease.id,
        sessionVersion: lease.version,
        question: 'Synthetic newer ordinary question',
        createdAt: new Date(Date.UTC(2040, 0, 1, 0, index)).toISOString(),
      };
      await f.artifactStorage.startRequest(turn);
      await f.artifactStorage.append({
        ...turn,
        answer: 'Synthetic newer ordinary answer',
        providerId: persisted.providerId,
        modelId: persisted.modelId,
        status: 'complete',
        sources: [],
        citations: [],
      });
    }
    await reopened.attachExisting(
      lease.id,
      lease.version,
      new Date().toISOString(),
    );
    const attached = reopened
      .getSnapshot()
      .sessions.find(row => row.id === reopened.getSnapshot().activeId);
    expect(attached?.messages.some(row => row.healthSummary)).toBe(false);
    expect(
      attached?.savedHistoryDisplay?.some(
        ({ row }) => row.kind === 'answer' && row.healthSummary,
      ),
    ).not.toBe(true);
    protect(false);
    view = await render(<Mounted {...props} store={reopened} />);
    expect(await screen.findByTestId(body)).toBeVisible();
    await act(async () => protect(true));
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(screen.getByText(exactSavedText)).toBeVisible();
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    await act(async () => protect(false));
    expect(screen.getByTestId(body)).toBeVisible();
    await act(async () => protect(true));
    expect(await screen.findByTestId(body)).toBeVisible();

    const otherSession = 'synthetic-other-summary-owner';
    await f.artifactStorage.createSession(
      otherSession,
      await f.artifactStorage.currentGeneration(),
    );
    await foreign.attachExisting(otherSession, 0, new Date().toISOString());
    await view.rerender(<Mounted {...props} store={foreign} />);
    // #3150: another (model's) conversation still shows the latest saved
    // Summary, as saved, without generating again.
    expect(await screen.findByTestId(body)).toBeVisible();
    expect(screen.getByText(exactSavedText)).toBeVisible();
    expect(f.synthesize).toHaveBeenCalledTimes(1);
  } finally {
    await view?.unmount();
    original.dispose();
    reopened.dispose();
    foreign.dispose();
    AppState.currentState = phase;
    f.close();
  }
});

// Exercise the stock admission reader with the same native scene contract.
let restoreOverviewScene: (() => void) | undefined;
beforeEach(() => {
  restoreOverviewScene = installOverviewNativeSceneFixture().restore;
});
afterEach(() => restoreOverviewScene?.());
