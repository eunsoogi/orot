import { useSyncExternalStore } from 'react';
import { AppState, type AppStateStatus } from 'react-native';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { syntheticDirectJPEG } from '../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import {
  syntheticFileSelection,
  syntheticFileTransport,
} from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import { protection } from '../testSupport/attachmentProtectionFixture';
import { createConversationSessions } from '../conversationSessions';
import { ConversationOwnedComposer } from '../ConversationOwnedComposer';
import { OverviewComposerOmitsFooter } from '../ConversationOverviewContent';
import { useConversationPhotoControls } from '../useConversationPhotoControls';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import {
  pickConversationFile,
  invalidateConversationFileDraft,
  consumeVerifiedConversationFile,
} from '../conversationFileNativeModule';

jest.mock(
  '../conversationExecutionNative',
  () => require('../testSupport/attachmentProtectionFixture').bridge,
);
jest.mock('../conversationFileNativeModule', () => ({
  hasConversationFilePicker: () => true,
  pickConversationFile: jest.fn(),
  removeConversationFile: jest.fn(async () => {}),
  invalidateConversationFileDraft: jest.fn(async () => {}),
  consumeVerifiedConversationFile: jest.fn(async () => null),
  conversationFileErrorCode: () => 'UNAVAILABLE',
}));
jest.mock('../conversationSelectedFileAuthorization', () => ({
  conversationSelectedFilePorts: {
    authorization: jest.fn(),
    grant: jest.fn(),
    confirm: jest.fn(),
  },
}));
jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: () => true,
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));
jest.mock('../../routes/recentSourceStorage', () => ({
  loadRecentSourceStorage: async () => ({
    openLocalAgentMemoryDatabase: async () => ({}),
    isCurrentLocalAgentMemoryDatabase: () => true,
  }),
}));
jest.mock('../../routes/recentSourceReader', () => ({
  loadRecentSourceMaterial: async () => [
    {
      id: 'audio',
      key: 'audio',
      kind: 'audio_recording',
      title: 'Synthetic recording',
      createdAt: '2090-01-01T00:00:00Z',
    },
  ],
}));
jest.mock('../recordingTranscriptPin', () =>
  require('../testSupport/recordingPinFixture'),
);
jest.mock('../generatedMaterialSelection', () => ({
  generatedMaterialSelection: async () => {
    const row = { kind: 'visit_questions', savedAt: '2090-01-01T00:00:00Z' };
    return {
      rows: [row],
      remove: jest.fn(),
      pick: async () => ({ preview: row, recheck: async () => true }),
    };
  },
}));

async function choose(name: RegExp) {
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = screen.getByTestId('conversation-attachment-sheet');
  await fireEvent.press(screen.getByRole('button', { name }));
  await act(async () => {
    await sheet.props.onDismiss();
  });
}

async function stage(kind: string) {
  if (kind === 'photo') {
    await fireEvent.press(
      screen.getByRole('button', { name: '첨부 항목 선택' }),
    );
    return () => {
      expect(screen.getByTestId('conversation-photo-tray')).toBeTruthy();
      expect(screen.getByTestId('conversation-attachment-sheet')).toBeTruthy();
    };
  }
  if (kind === 'file') {
    const selected = syntheticFileSelection(
      syntheticFileTransport(),
    ) as Extract<SelectedAiResolution, { status: 'ready' }>;
    const access = { current: () => true, subscribe: () => () => {} };
    jest
      .mocked(conversationSelectedFilePorts.authorization)
      .mockResolvedValue({ selected, ...access });
    jest.mocked(conversationSelectedFilePorts.grant).mockResolvedValue(access);
    jest.mocked(pickConversationFile).mockResolvedValueOnce({
      id: 'synthetic',
      mediaType: 'text/plain',
      byteCount: 11,
    });
    await choose(/^파일/);
    await screen.findByTestId('conversation-file-selection');
    return () =>
      expect(screen.getByTestId('conversation-file-remove')).toBeTruthy();
  }
  if (kind === 'recording list' || kind === 'material list') {
    const recording = kind === 'recording list';
    await choose(recording ? /^녹음/ : /^생성된 자료/);
    const name = recording ? /^Synthetic recording/ : /^진료 질문/;
    await screen.findByRole('button', { name });
    return () => expect(screen.getByRole('button', { name })).toBeTruthy();
  }
  if (kind === 'recording') {
    await choose(/^녹음/);
    await fireEvent.press(
      await screen.findByRole('button', { name: /^Synthetic recording/ }),
    );
    return () =>
      expect(
        screen.getByTestId('conversation-recording-selection'),
      ).toBeTruthy();
  }
  await choose(/^생성된 자료/);
  await fireEvent.press(
    await screen.findByRole('button', { name: /^진료 질문/ }),
  );
  return () =>
    expect(
      screen.getByRole('button', { name: /^선택한 생성 자료 제거/ }),
    ).toBeTruthy();
}

const draft = '  입력한 초안\n다음 줄  ';
const transitions = [
  ['inactive', 'active'],
  ['inactive', 'background', 'active'],
  ['lock', 'unlock', 'active'],
] as const;
const examples = ['overview', 'conversation'].flatMap(route =>
  [
    'photo',
    'file',
    'recording',
    'material',
    'recording list',
    'material list',
  ].flatMap(kind => transitions.map(phases => ({ route, kind, phases }))),
);

test.each(examples)(
  '$route retains $kind and draft through $phases',
  async ({ route, kind, phases }) => {
    const previous = AppState.currentState;
    AppState.currentState = 'active';
    protection.reset();
    const listeners = new Set<(phase: AppStateStatus) => void>();
    const watch = jest
      .spyOn(AppState, 'addEventListener')
      .mockImplementation((event, fn) => {
        if (event === 'change') listeners.add(fn);
        return {
          remove: () => {
            listeners.delete(fn);
          },
        };
      });
    const store = createConversationSessions();
    const id = store.getSnapshot().activeId;
    const send = jest.fn();
    const overview = route === 'overview';
    store.setDraft(id, draft);
    if (kind === 'photo')
      store.directPhotoDrafts.replace(id, [syntheticDirectJPEG]);
    const entry = Object.assign(() => AppState.currentState === 'active', {
      routeOwnsDraft: () => true,
    });
    function Host() {
      const snapshot = useSyncExternalStore(store.subscribe, store.getSnapshot);
      const photo = useConversationPhotoControls(store, id);
      return (
        <OverviewComposerOmitsFooter.Provider value={overview}>
          <ConversationOwnedComposer
            store={store}
            session={snapshot.sessions.find(item => item.id === id)!}
            controls={{ photo, status: '', trailingAction: undefined }}
            isEntryCurrent={entry}
            referenceRevision={1}
            referenceRouteKey={route}
            compact={overview}
            preflightError=""
            onSend={send}
          />
        </OverviewComposerOmitsFooter.Provider>
      );
    }
    const view = await render(<Host />);
    try {
      const assertSelection = await stage(kind);
      assertSelection();
      jest.mocked(invalidateConversationFileDraft).mockClear();
      jest.mocked(consumeVerifiedConversationFile).mockClear();
      for (const phase of phases) {
        await act(async () => {
          if (phase === 'lock' || phase === 'unlock') {
            expect(protection.observing()).toBe(true);
            protection.change(phase === 'unlock');
          } else {
            AppState.currentState = phase;
            expect(listeners.size).toBeGreaterThan(0);
            listeners.forEach(listener => listener(phase));
          }
        });
        await view.rerender(<Host />);
        assertSelection();
        if (phase === 'lock' || phase === 'inactive' || phase === 'background')
          expect(store.directPhotoDrafts.paused()).toBe(true);
        if (kind === 'file') {
          expect(invalidateConversationFileDraft).not.toHaveBeenCalled();
          expect(consumeVerifiedConversationFile).not.toHaveBeenCalled();
        }
        expect(screen.getByTestId('rag-conversation-input').props.value).toBe(
          draft,
        );
        expect(send).not.toHaveBeenCalled();
      }
    } finally {
      await view.unmount();
      store.dispose();
      watch.mockRestore();
      AppState.currentState = previous;
      protection.reset();
    }
  },
);
