import { act, fireEvent, screen } from '@testing-library/react-native';
import { resolveSettingsConsentOwner } from '../../agent/execution/settingsConsentOwner';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../agent/execution/settingsConsentCatalog';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import {
  syntheticFileSelection,
  type MutableFileSelection,
} from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { conversationDirectPhotoPorts } from '../conversationDirectPhotoPorts';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts as ports } from '../conversationSelectedFileAuthorization';
import * as dispatch from '../dispatchConversationFileSend';
import { renderStagedFileComposer } from '../testSupport/stagedFileComposer';

// Real selection store, consent owner and selected-file authorization; only
// storage I/O, provider resolution, credentials, consent rows, the original and
// the transport are synthetic.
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
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'stub' },
  setGenericPassword: jest.fn(async () => true),
  getGenericPassword: jest.fn(async () => false),
}));
jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../agent/execution/settingsConsentCredential', () => ({
  settingsConsentCredential: async () => ({
    epoch: 'epoch-1',
    isCurrent: () => true,
    subscribe: () => () => {},
  }),
}));
jest.mock('../../storage/settingsConsentAuthority', () => ({
  settingsConsentAuthority: () => ({
    current: async () => ({ generation: 'gen-1' }),
    witness: () => () => true,
    subscribe: () => () => {},
  }),
}));

const { createSelectedFileSettingsAuthorization } = jest.requireActual(
  '../conversationSelectedFileAuthorization',
);
type Current = { current: () => boolean };
const DRAFT = '합성 질문';
const UNSUPPORTED =
  '현재 선택한 모델은 파일 첨부를 지원하지 않아요. 파일을 지원하는 모델을 선택하거나 첨부 파일을 제거해 주세요.';
const NOTICE =
  '승인한 뒤 전송 대상이나 모델 상태가 바뀌어 파일을 보내지 않았어요. 다시 보내면 바뀐 대상을 먼저 확인해요.';
const UNAVAILABLE =
  '선택한 파일에 접근할 수 없어요. 이 기기에 저장된 파일을 다시 선택해 주세요.';
const fields: Record<string, (s: MutableFileSelection) => void> = {
  recipient: s => {
    s.recipient = 'changed';
  },
  selection: s => {
    (s.selection as { modelId: string }).modelId = 'new';
  },
  model: s => {
    (s.option as { modelId: string }).modelId = 'new';
  },
  availability: s => {
    (s.option.availability as { status: string }).status = 'unavailable';
  },
};
const spy = jest.spyOn(dispatch, 'dispatchConversationFileSend');
let keyHook: (() => void) | undefined;

test.each([
  ...Object.keys(fields),
  'saveModel',
  'saveProvider',
  'saveStableGrant',
  'readSave',
  'readKey',
  'readField',
  'cancel',
  'abort',
  'replaceTurn',
  'unmount',
  'photoOnly',
  'control',
])('a send the composer owns: %s', async mode => {
  jest.clearAllMocks();
  const unmounted = mode === 'unmount';
  let saved: Promise<void> | undefined;
  let replacement: Promise<unknown> | undefined;
  let authorization: Current | null | undefined;
  let grant: Current | null | undefined;
  const transport = jest.fn(async (_request: { body?: string }) => ({
    status: 200,
    json: {
      type: 'message',
      role: 'assistant',
      content: [{ type: 'text', text: 'ok' }],
      stop_reason: 'end_turn',
    },
  }));
  const selected = syntheticFileSelection(transport, () => keyHook?.());
  jest.mocked(resolveSelectedAiProvider).mockResolvedValue(selected as never);
  const { store, id, view, draft } = await renderStagedFileComposer(DRAFT);
  const identity = {
    ...selected.selection,
    recipient: selected.recipient,
    authorityGeneration: 'gen-1',
    credentialEpoch: 'epoch-1',
  };
  const readGrant = jest.fn(async () => ({
    version: 1,
    catalogVersion: SETTINGS_CONSENT_CATALOG_VERSION,
    identity,
    permissions: settingsPermissionsForFeature(
      'conversation',
      identity.providerId,
      { directPhoto: true, selectedFile: mode !== 'photoOnly' },
    ),
  }));
  const authorize = createSelectedFileSettingsAuthorization({
    resolveOwner: resolveSettingsConsentOwner,
    readGrant,
  });
  const change = () => {
    saved = providerSelectionStore.save({
      ...selected.selection,
      ...(mode === 'saveProvider'
        ? { providerId: 'other' }
        : { modelId: 'other' }),
    });
    return saved;
  };
  keyHook =
    mode === 'readKey'
      ? () => {
          change();
        }
      : undefined;
  jest.mocked(ports.authorization).mockImplementation(async () => {
    authorization = await conversationDirectPhotoPorts.authorization();
    return authorization as never;
  });
  jest.mocked(ports.grant).mockImplementation(async (...args) => {
    grant =
      mode === 'saveStableGrant'
        ? { current: () => true }
        : await authorize(...args);
    return (grant && { subscribe: () => () => {}, ...grant }) as never;
  });
  jest
    .mocked(fileNative.consumeVerifiedConversationFile)
    .mockImplementation(async () => {
      if (mode === 'readSave') await change();
      if (mode === 'readField') fields.availability(selected);
      return {
        mediaType: 'text/plain',
        byteCount: 11,
        utf8Text: 'hello world',
        base64: 'aGVsbG8gd29ybGQ=',
      };
    });
  jest.mocked(ports.confirm).mockImplementationOnce(
    () =>
      new Promise(resolve => {
        resolve(mode !== 'cancel');
        if (mode.startsWith('save')) change();
        else if (mode === 'abort')
          fireEvent.press(
            screen.getByRole('button', { name: '첨부 파일 제거' }),
          );
        else if (mode === 'replaceTurn') {
          store.cancel(id);
          store.setDraft(id, '다른 질문');
          replacement = store.send(id, async () => ({
            status: 'answer',
            answer: 'ok',
            citations: [],
          }));
          change();
        } else if (mode === 'unmount') {
          view.unmount();
          change();
        } else fields[mode]?.(selected);
      }),
  );
  try {
    await fireEvent.press(screen.getByTestId('rag-conversation-send'));
    await act(async () => {
      await saved;
      await replacement;
    });
    const status = (await spy.mock.results[0]!.value).status;
    const alerts = unmounted
      ? []
      : screen.queryAllByRole('alert').map(a => a.props.children);
    const retained = unmounted
      ? false
      : !!screen.queryByRole('button', { name: '첨부 파일 제거' });
    const counts = [
      jest.mocked(ports.confirm).mock.calls.length,
      jest.mocked(fileNative.consumeVerifiedConversationFile).mock.calls.length,
      transport.mock.calls.length,
    ];
    const read = mode.startsWith('read');
    const normal = mode === 'control';
    const changed = mode.startsWith('save') || mode in fields;
    expect(counts).toEqual([
      mode === 'photoOnly' ? 0 : 1,
      read || normal ? 1 : 0,
      normal ? 1 : 0,
    ]);
    if (changed || mode === 'cancel' || read) {
      expect(draft()).toBe(DRAFT);
      expect(retained).toBe(!read);
    }
    if (!unmounted) expect(screen.queryByText(UNSUPPORTED)).toBeNull();
    const other: Record<string, string> = {
      control: 'answer',
      cancel: 'refused',
      photoOnly: 'missing_settings_consent',
    };
    const silent = other[mode] ?? 'cancelled';
    expect(status).toBe(
      changed ? 'route_changed' : read ? 'unavailable' : silent,
    );
    if (mode !== 'photoOnly')
      expect(alerts).toEqual(changed ? [NOTICE] : read ? [UNAVAILABLE] : []);
  } finally {
    if (!unmounted) view.unmount();
    store.dispose();
  }
});
