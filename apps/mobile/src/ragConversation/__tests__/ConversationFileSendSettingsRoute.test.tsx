import '../testSupport/mockLocalConversationFileAttachment';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { resolveSettingsConsentOwner } from '../../agent/execution/settingsConsentOwner';
import {
  SETTINGS_CONSENT_CATALOG_VERSION,
  settingsPermissionsForFeature,
} from '../../agent/execution/settingsConsentCatalog';
import { resolveSelectedAiProvider } from '../../aiFeatures/integration/provider';
import { syntheticFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { bindLocalProtectedDataGeneration } from '../../encounterReview/localEncounterProtection';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { conversationDirectPhotoPorts } from '../conversationDirectPhotoPorts';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts as ports } from '../conversationSelectedFileAuthorization';
import * as dispatch from '../dispatchConversationFileSend';
import { syntheticFileRead } from '../testSupport/approveSyntheticFile';
import { renderStagedFileComposer } from '../testSupport/stagedFileComposer';

// Real selection store, consent owner and selected-file authorization; only
// storage I/O, provider resolution, credentials, consent rows, the original and
// the transport are synthetic.

jest.mock('../../storage/deviceKeychain', () =>
  require('../../../test-support/keychainMock').emptyWritableKeychainMock(),
);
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
const NOTICE =
  '전송 대상이나 모델 상태가 바뀌어 파일을 보내지 않았어요. 다시 보내 주세요.';
const UNAVAILABLE =
  '선택한 파일에 접근할 수 없어요. 이 기기에 저장된 파일을 다시 선택해 주세요.';
const spy = jest.spyOn(dispatch, 'dispatchConversationFileSend');

test.each([
  'saveModel',
  'saveProvider',
  'saveStableGrant',
  'readSave',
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
  let grant: Current | null = null;
  jest
    .mocked(bindLocalProtectedDataGeneration)
    .mockReturnValue(async current => current?.() ?? true);
  const selected = syntheticFileSelection();
  jest.mocked(resolveSelectedAiProvider).mockResolvedValue(selected as never);
  const { store, id, view, draft, send } =
    await renderStagedFileComposer(DRAFT);
  send.mockResolvedValue({ status: 'answer', answer: 'ok', citations: [] });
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
      {
        directPhoto: true,
        ...(mode === 'photoOnly' ? {} : { selectedFile: 'original' }),
      },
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
  jest.mocked(ports.authorization).mockImplementation(async () => {
    authorization = await conversationDirectPhotoPorts.authorization();
    return authorization as never;
  });
  /** What else happens once the stored consent has been read. */
  const meanwhile = async () => {
    if (mode.startsWith('save')) change();
    else if (mode === 'abort')
      fireEvent.press(screen.getByRole('button', { name: '첨부 파일 제거' }));
    else if (mode === 'replaceTurn') {
      store.setDraft(id, '다른 질문');
      replacement = store.send(id, async () => ({
        status: 'answer',
        answer: 'ok',
        citations: [],
      }));
    } else if (mode === 'unmount') {
      await view.unmount();
      change();
    }
  };
  jest.mocked(ports.grant).mockImplementation(async (...args) => {
    grant =
      mode === 'saveStableGrant'
        ? { current: () => true }
        : await authorize(...args);
    await meanwhile();
    return (
      grant && {
        transfer: 'original' as const,
        subscribe: () => () => {},
        ...grant,
      }
    );
  });
  jest
    .mocked(fileNative.consumeVerifiedConversationFile)
    .mockImplementation(async () => {
      if (mode === 'readSave') await change();
      return syntheticFileRead;
    });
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
      jest.mocked(fileNative.consumeVerifiedConversationFile).mock.calls.length,
      send.mock.calls.length,
    ];
    const read = mode.startsWith('read');
    const normal = mode === 'control';
    const changed = mode.startsWith('save');
    expect(counts).toEqual([read || normal ? 1 : 0, normal ? 1 : 0]);
    if (changed || read) {
      expect(draft()).toBe(DRAFT);
      expect(retained).toBe(!read);
    }
    const other: Record<string, string> = {
      control: 'answer',
      photoOnly: 'missing_settings_consent',
      // Leaving goes on; the model that was chosen meanwhile ends it.
      unmount: 'route_changed',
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
