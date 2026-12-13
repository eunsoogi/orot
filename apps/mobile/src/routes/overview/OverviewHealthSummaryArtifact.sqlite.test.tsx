import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';
import {
  act,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { createConversationSessions } from '../../ragConversation/conversationSessions';
import { useRecentSavedMaterial } from '../useRecentSavedMaterial';
import { subscribeRecentMaterialChanges } from '../../storage/agentMemoryVisibilityEvents';
import {
  listRecentMaterial,
  listGeneratedReports,
} from '../../generatedReports/catalog';
import { protectedConversationCatalogRemoval } from '../../generatedReports/protectedConversationCatalogRemoval';
import { readProtectedRecentMaterialPage } from '../../generatedReports/certifiedRecentMaterialPage';
import type { RecentMaterialLoader } from '../../generatedReports/recentMaterialReader';
import { guardedNativeDatabase } from '../../storage/protectedReadEpoch';
import {
  overviewAppHealthSummaryFixture,
  overviewHealthSummaryFixture,
} from './overviewHealthSummaryFixture';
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

function expectSharedHeading() {
  expect(screen.getByRole('header', { name: '건강 기록 요약' })).toBeVisible();
  const icon = screen.getByTestId(
    'overview-artifact-health-summary-heading-icon',
  );
  expect(icon.children[0]).toHaveProp('symbolName', 'heart.text.square');
}
const phase = AppState.currentState;
beforeEach(() => {
  AppState.currentState = 'active';
});
afterEach(() => {
  AppState.currentState = phase;
});

test('Home Create and cold Home reselection use the same canonical saved Summary, with no second generation', async () => {
  const protect = protection();
  const f = await overviewAppHealthSummaryFixture();
  const options = f.services.conversationSessionOptions!;
  const store = createConversationSessions(options());
  await store.synchronizeModel();
  const resolveArchivedCitation = jest.fn(async () => undefined);
  const props = {
    active: true,
    store,
    services: { ...f.services, resolveArchivedCitation },
    openStorage: f.openStorage,
    onOpenSource: jest.fn(),
    onLinkError: jest.fn(),
  };
  const lease = {
    database: guardedNativeDatabase(f.database),
    isCurrent: () => true,
  };
  const load: RecentMaterialLoader = (before, request) =>
    readProtectedRecentMaterialPage(lease, before, request!);
  const recent = await renderHook(() =>
    useRecentSavedMaterial(
      true,
      undefined,
      load,
      true,
      true,
      undefined,
      subscribeRecentMaterialChanges,
      false,
      undefined,
      undefined,
      true,
    ),
  );
  await waitFor(() => expect(recent.result.current.state).toBe('ready'));
  expect(recent.result.current.rows).toHaveLength(0);
  const view = await render(<Mounted {...props} />);
  let reopened: ReturnType<typeof createConversationSessions> | undefined;
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    expectSharedHeading();
    expect(f.synthesize).not.toHaveBeenCalled();
    await fireEvent.press(screen.getByTestId(create));
    await screen.findByTestId(body);
    expectSharedHeading();
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    const message = store
      .getSnapshot()
      .sessions.find(s => s.id === store.getSnapshot().activeId)
      ?.messages.find(item => item.healthSummary);
    expect(message?.retainedTurnId).toBeTruthy();
    const persisted = await f.artifactStorage.read(message!.retainedTurnId!);
    expect(persisted?.healthSummary).toEqual(message?.healthSummary?.reference);
    expect(await f.storage.list()).toHaveLength(1);
    const key = 'summary:' + persisted!.healthSummary!.summaryId;
    expect((await listRecentMaterial(f.database)).map(row => row.key)).toEqual([
      key,
    ]);
    await waitFor(() =>
      expect(recent.result.current.rows.map(row => row.key)).toEqual([key]),
    );
    await recent.unmount();
    expect(resolveArchivedCitation).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByTestId(
        'overview-artifact-health-summary-section-0-citation-0',
      ),
    );
    await waitFor(() =>
      expect(resolveArchivedCitation).toHaveBeenCalledWith(
        expect.objectContaining({
          turnId: message!.retainedTurnId,
          summary: {
            id: persisted!.healthSummary!.summaryId,
            revision: expect.any(String),
          },
        }),
        0,
        expect.anything(),
      ),
    );

    await act(async () => {
      protect(false);
    });
    expect(screen.getByTestId(body)).toBeVisible();
    await act(async () => {
      protect(true);
    });
    await screen.findByTestId(body);
    reopened = createConversationSessions(options());
    await reopened.synchronizeModel();
    await view.rerender(<Mounted {...props} store={reopened} />);
    await screen.findByTestId(body);
    expect(f.synthesize).toHaveBeenCalledTimes(1);
    const rows = await listGeneratedReports(f.database, undefined, true);
    const row = rows.find(
      item => item.id === persisted!.healthSummary!.summaryId,
    );
    if (!row) throw new Error('Missing synthetic health summary');
    const remove = await protectedConversationCatalogRemoval(
      f.database,
      owner => owner === f.database,
    )(row, new AbortController().signal, () => true);
    await act(async () => {
      expect(await remove?.()).toBe(true);
    });
    expect(await f.artifactStorage.read(message!.retainedTurnId!)).toBeNull();
    await screen.findByRole('alert');
    expect(screen.queryByTestId(body)).toBeNull();
  } finally {
    await view.unmount();
    reopened?.dispose();
    store.dispose();
    f.close();
  }
});

test('native protection denial stops a Home Create tap before any selected generation', async () => {
  const protect = protection();
  const f = await overviewHealthSummaryFixture();
  const store = createConversationSessions(
    f.services.conversationSessionOptions!(),
  );
  await store.synchronizeModel();
  const view = await render(
    <Mounted
      active
      store={store}
      services={f.services}
      openStorage={f.openStorage}
      onOpenSource={jest.fn()}
      onLinkError={jest.fn()}
    />,
  );
  try {
    await waitFor(() => expect(screen.getByTestId(create)).toBeEnabled());
    await act(async () => {
      protect(false);
    });
    expect(screen.getByTestId(create)).toBeEnabled();
    await fireEvent.press(screen.getByTestId(create));
    expect(await screen.findByText(/잠금을 해제/)).toBeVisible();
    expect(f.synthesize).not.toHaveBeenCalled();
  } finally {
    await view.unmount();
    store.dispose();
    f.close();
  }
});

// Exercise the stock admission reader with the same native scene contract.
let restoreOverviewScene: (() => void) | undefined;
beforeEach(() => {
  restoreOverviewScene = installOverviewNativeSceneFixture().restore;
});
afterEach(() => restoreOverviewScene?.());
