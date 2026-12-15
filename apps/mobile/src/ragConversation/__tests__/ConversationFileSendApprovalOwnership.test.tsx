import { act, fireEvent, render, screen } from '@testing-library/react-native';
import type { SelectedAiResolution } from '../../aiFeatures/integration/provider';
import {
  selectedFileRouteChanges,
  syntheticFileSelection,
  syntheticFileTransport,
} from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { AttachmentChooserEnabled } from '../ConversationAttachmentChooser';
import { ConversationRecordingComposer } from '../ConversationRecordingComposer';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import { createConversationSessions } from '../conversationSessions';

jest.mock('../conversationFileNativeModule', () => ({
  hasConversationFilePicker: jest.fn(() => true),
  pickConversationFile: jest.fn(),
  removeConversationFile: jest.fn(async () => {}),
  invalidateConversationFileDraft: jest.fn(async () => {}),
  consumeVerifiedConversationFile: jest.fn(async () => null),
  conversationFileErrorCode: jest.fn(() => 'UNAVAILABLE'),
}));

jest.mock('../conversationSelectedFileAuthorization', () => ({
  conversationSelectedFilePorts: {
    authorization: jest.fn(),
    grant: jest.fn(),
    confirm: jest.fn(),
  },
}));

type ReadySelection = Extract<SelectedAiResolution, { status: 'ready' }>;
type Route = {
  selected: ReadySelection;
  /** Simulates a settings-store selection write observed by the caller. */
  storeChange: () => void;
};
const DRAFT = 'Summarize this synthetic note.';
const ROUTE_CHANGED =
  '승인한 뒤 전송 대상이나 모델 상태가 바뀌어 파일을 보내지 않았어요. 다시 보내면 바뀐 대상을 먼저 확인해요.';
const UNSUPPORTED =
  '현재 선택한 모델은 파일 첨부를 지원하지 않아요. 파일을 지원하는 모델을 선택하거나 첨부 파일을 제거해 주세요.';

async function setup(onConfirm: (route: Route) => boolean) {
  jest.clearAllMocks();
  const transport = syntheticFileTransport();
  const selected = syntheticFileSelection(transport) as ReadySelection;
  let routeCurrent = true;
  const listeners = new Set<() => void>();
  const storeChange = () => {
    routeCurrent = false;
    listeners.forEach(listener => listener());
  };
  jest.mocked(fileNative.pickConversationFile).mockResolvedValueOnce({
    id: 'synthetic-receipt',
    mediaType: 'text/plain',
    byteCount: 11,
  });
  jest.mocked(conversationSelectedFilePorts.authorization).mockResolvedValue({
    selected,
    current: () => routeCurrent,
    subscribe: listener => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
  });
  jest.mocked(conversationSelectedFilePorts.grant).mockResolvedValue({
    current: () => true,
    subscribe: () => () => {},
  });
  jest
    .mocked(conversationSelectedFilePorts.confirm)
    .mockImplementationOnce(async () => onConfirm({ selected, storeChange }));
  const store = createConversationSessions();
  const id = store.getSnapshot().activeId;
  store.setDraft(id, DRAFT);
  const session = store.getSnapshot().sessions.find(item => item.id === id)!;
  const view = await render(
    <AttachmentChooserEnabled.Provider value>
      <ConversationRecordingComposer
        unified
        ordinaryEntry
        modelRevision={1}
        routeKey="overview"
        session={session}
        store={store}
        send={jest.fn(async () => ({ status: 'unavailable' as const }))}
        onChangeText={value => store.setDraft(id, value)}
        compact={false}
        preflightError=""
        photo={{ status: 'empty', onSelect: jest.fn(), onRemove: jest.fn() }}
      />
    </AttachmentChooserEnabled.Provider>,
  );
  await fireEvent.press(screen.getByRole('button', { name: '첨부 항목 선택' }));
  const sheet = await screen.findByTestId('conversation-attachment-sheet');
  await fireEvent.press(screen.getByRole('button', { name: /^파일/ }));
  await act(async () => {
    await sheet.props.onDismiss();
  });
  await screen.findByTestId('conversation-file-selection');
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await act(async () => {});
  expect(conversationSelectedFilePorts.confirm).toHaveBeenCalledTimes(1);
  expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
  expect(transport).not.toHaveBeenCalled();
  expect(store.getSnapshot().sessions.find(s => s.id === id)?.draft).toBe(
    DRAFT,
  );
  return () => {
    view.unmount();
    store.dispose();
  };
}

test.each([
  [
    'a changed approved model',
    ({ selected }: Route) => {
      selectedFileRouteChanges.model(selected);
      return true;
    },
  ],
  [
    'a settings-store selection change',
    ({ storeChange }: Route) => {
      storeChange();
      return true;
    },
  ],
])(
  '%s during confirmation shows the route notice and keeps draft and file',
  async (_name, onConfirm) => {
    const dispose = await setup(onConfirm);
    try {
      expect(await screen.findByText(ROUTE_CHANGED)).toBeTruthy();
      expect(screen.queryByText(UNSUPPORTED)).toBeNull();
      expect(screen.getByTestId('conversation-file-selection')).toBeTruthy();
    } finally {
      dispose();
    }
  },
);

test('a user cancel during confirmation stays silent', async () => {
  const dispose = await setup(() => false);
  try {
    expect(screen.queryByText(ROUTE_CHANGED)).toBeNull();
    expect(screen.getByTestId('conversation-file-selection')).toBeTruthy();
  } finally {
    dispose();
  }
});

test('removing the selected file during confirmation stays silent', async () => {
  const dispose = await setup(({ selected }) => {
    selectedFileRouteChanges.model(selected);
    fireEvent.press(screen.getByTestId('conversation-file-remove'));
    return true;
  });
  try {
    expect(screen.queryByText(ROUTE_CHANGED)).toBeNull();
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
  } finally {
    dispose();
  }
});
