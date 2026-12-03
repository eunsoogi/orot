import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { AppState } from 'react-native';
import { createRecordRepository, runMigrations } from '@orot/storage';
import { createHealthEvidenceTestDatabase } from '../../healthEvidence/localEvidenceTestSupport';
import { t } from '../../i18n';
import { ConversationScreen } from '../../ragConversation/ConversationScreen';
import { useConversationSessions } from '../../ragConversation/ConversationSessionsContext';
import type { ConversationExecutionEvent } from '../../ragConversation/conversationExecutionLease';
import { conversationExecutionNative } from '../../ragConversation/conversationExecutionNative';
import { directPhotoComposerFixture } from '../../ragConversation/testSupport/directPhotoComposerFixture';
import { notifyRecentSourceSaved } from '../../storage/recentSourceEvents';
import {
  isCurrentLocalAgentMemoryDatabase,
  openLocalAgentMemoryDatabase,
} from '../../storage/secureDatabase';
import { ConversationModelSelectorControl } from '../../aiFeatures/integration/ConversationModelSelectorControl';
import { AppRouteContent } from '../AppRouteContent';
import { recordsRouteTestProps } from '../testSupport/recordsRouteTestProps';
import { createNavigationController } from '../../navigation/navigationController';
import type { AppNavigationRoute } from '../appNavigationRoute';

jest.mock('../../storage/secureDatabase', () => ({
  isCurrentLocalAgentMemoryDatabase: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative');
jest.mock('../../ragConversation/conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: () => false,
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../../ragConversation/ConversationSessionsContext', () => ({
  ...jest.requireActual('../../ragConversation/ConversationSessionsContext'),
  useConversationSessions: jest.fn(),
}));
jest.mock('@react-navigation/native', () => ({
  ...jest.requireActual('@react-navigation/native'),
  useIsFocused: () => true,
}));
jest.mock('./OverviewMetrics', () => ({ OverviewMetrics: () => null }));

const title = t('overview.firstUse.title');
const example = t('overview.firstUse.visitExample');

async function setup() {
  const sqlite = createHealthEvidenceTestDatabase();
  await runMigrations(sqlite.database);
  const { store, close } = await directPhotoComposerFixture({ hold: true });
  const protectedEvents = new Set<
    (event: ConversationExecutionEvent) => void
  >();
  let allowed = true;
  jest.mocked(useConversationSessions).mockReturnValue(store);
  jest.mocked(isCurrentLocalAgentMemoryDatabase).mockReturnValue(true);
  jest.mocked(openLocalAgentMemoryDatabase).mockResolvedValue(sqlite.database);
  jest.mocked(conversationExecutionNative).mockReturnValue({
    bridgeAvailable: true,
    currentPhase: () => 'active',
    protectedDataAvailable: async () => allowed,
    begin: async () => true,
    isActive: async () => true,
    end: jest.fn(),
    subscribe(listener) {
      protectedEvents.add(listener);
      return () => {
        protectedEvents.delete(listener);
      };
    },
  });
  const nav = createNavigationController<AppNavigationRoute>('root');
  const push = jest.fn();
  const send = jest.fn(async (_question: string) => {
    throw new Error('Synthetic explicit send');
  });
  const openModel = jest.fn();
  const previousPhase = AppState.currentState;
  AppState.currentState = 'active';
  return {
    sqlite,
    push,
    send,
    openModel,
    render: () =>
      render(
        <ConversationScreen
          isEntryCurrent={() => true}
          onBack={jest.fn()}
          onOpenSource={jest.fn()}
          onSend={send}
          providerSelection={
            <ConversationModelSelectorControl
              embedded
              shown={{ status: 'selection-required' }}
              onPress={openModel}
            />
          }
          overviewContent={
            <AppRouteContent
              {...recordsRouteTestProps()}
              activeTab="overview"
              actions={{
                route: nav.getSnapshot().currentRoute,
                push,
                replace: jest.fn(),
                onBack: jest.fn(),
                onHome: jest.fn(),
                registerLeaveState: () => () => {},
              }}
            />
          }
        />,
      ),
    revoke() {
      allowed = false;
      for (const listener of protectedEvents)
        listener({ kind: 'protectedData', available: false });
    },
    dispose() {
      close();
      sqlite.close();
      AppState.currentState = previousPhase;
    },
  };
}

test('confirmed empty Overview offers optional model settings, draft-only examples and the existing recording route', async () => {
  const f = await setup();
  const ui = await f.render();
  try {
    await screen.findByRole('header', { name: title });
    await fireEvent.press(screen.getByTestId('ai-feature-select-provider'));
    expect(f.openModel).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByRole('button', { name: example }));
    const input = screen.getByTestId('rag-conversation-input');
    expect(input).toHaveProp('value', example);
    await fireEvent.changeText(input, '수정한 합성 질문');
    await fireEvent.press(
      screen.getByRole('button', { name: t('overview.firstUse.diaryExample') }),
    );
    expect(input).toHaveProp('value', '수정한 합성 질문');
    expect(f.send).not.toHaveBeenCalled();
    await fireEvent.press(
      screen.getByRole('button', { name: t('overview.firstUse.add') }),
    );
    expect(f.push).toHaveBeenCalledWith('recording');
    await fireEvent(
      screen.getByTestId('rag-conversation-send'),
      'composerPress',
    );
    await waitFor(() => expect(f.send).toHaveBeenCalledTimes(1));
    expect(f.send.mock.calls[0]?.[0]).toBe('수정한 합성 질문');
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('loading, failed and revoked reads never publish empty; a retry and committed insert recheck actual SQLite', async () => {
  const f = await setup();
  let fail!: (reason: Error) => void;
  jest.mocked(openLocalAgentMemoryDatabase).mockImplementationOnce(
    () =>
      new Promise((_resolve, reject) => {
        fail = reject;
      }),
  );
  const ui = await f.render();
  try {
    expect(screen.getByText(t('overview.firstUse.loading'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
    await waitFor(() => expect(fail).toBeDefined());
    await act(() => fail(new Error('Synthetic database failure')));
    expect(screen.getByText(t('overview.firstUse.failed'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
    await fireEvent.press(
      screen.getByRole('button', { name: t('overview.firstUse.retry') }),
    );
    await screen.findByText(title);
    await createRecordRepository(f.sqlite.database).put('source_record', {
      id: 'synthetic-record',
      sourceKind: 'audio_recording',
      ingestedAt: '2026-11-22T09:31:00.000Z',
      recordedAt: '2026-11-22T09:31:00.000Z',
      effectiveAt: '2026-11-22T09:31:00.000Z',
      provenance: { origin: 'user_reported', sourceRecordIds: [] },
      reviewState: { status: 'unreviewed' },
    });
    await act(() => notifyRecentSourceSaved());
    expect(screen.queryByTestId('overview-first-use')).toBeNull();
    expect(screen.queryByText(t('overview.firstUse.loading'))).toBeNull();
    await act(() => f.revoke());
    expect(screen.getByText(t('overview.firstUse.locked'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});

test('a read that finishes after access is revoked cannot show the empty guidance', async () => {
  const f = await setup();
  let release!: () => void;
  jest.mocked(openLocalAgentMemoryDatabase).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        release = () => resolve(f.sqlite.database);
      }),
  );
  const ui = await f.render();
  try {
    await waitFor(() => expect(release).toBeDefined());
    await act(() => f.revoke());
    await act(() => release());
    expect(screen.getByText(t('overview.firstUse.locked'))).toBeVisible();
    expect(screen.queryByText(title)).toBeNull();
    expect(f.send).not.toHaveBeenCalled();
  } finally {
    await ui.unmount();
    f.dispose();
  }
});
