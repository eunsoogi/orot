import '../testSupport/mockSelectedFileAuthorization';
import '../testSupport/mockConversationFilePicker';
import { act, fireEvent, screen } from '@testing-library/react-native';
import { gate } from '../../../test-support/deferred';
import { syntheticFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import * as fileNative from '../conversationFileNativeModule';
import { conversationSelectedFilePorts } from '../conversationSelectedFileAuthorization';
import { syntheticFileGrant } from '../testSupport/approveSyntheticFile';
import { renderStagedFileComposer } from '../testSupport/stagedFileComposer';

const DRAFT = 'Summarize this synthetic note.';
const ROUTE_CHANGED =
  '전송 대상이나 모델 상태가 바뀌어 파일을 보내지 않았어요. 다시 보내 주세요.';

/** Sends one staged file whose model changes while its consent is checked. */
async function setup(during: () => Promise<void> = async () => {}) {
  jest.clearAllMocks();
  const consentCheck = gate();
  let current = true;
  jest.mocked(conversationSelectedFilePorts.authorization).mockResolvedValue({
    selected: syntheticFileSelection(),
    current: () => current,
    subscribe: () => () => {},
  });
  jest
    .mocked(conversationSelectedFilePorts.grant)
    .mockImplementationOnce(async () => {
      await consentCheck.wait;
      return syntheticFileGrant;
    });
  const { store, view, draft, send } = await renderStagedFileComposer(DRAFT);
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await during();
  current = false;
  await act(async () => consentCheck.release());
  expect(fileNative.consumeVerifiedConversationFile).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(draft()).toBe(DRAFT);
  return async () => {
    await view.unmount();
    store.dispose();
  };
}

test('a model change before the send shows the notice and keeps draft and file', async () => {
  const dispose = await setup();
  try {
    expect(await screen.findByText(ROUTE_CHANGED)).toBeTruthy();
    expect(screen.getByTestId('conversation-file-selection')).toBeTruthy();
  } finally {
    await dispose();
  }
});

test('removing the file while its consent is checked stays silent', async () => {
  const dispose = await setup(async () => {
    await fireEvent.press(screen.getByTestId('conversation-file-remove'));
  });
  try {
    expect(screen.queryByText(ROUTE_CHANGED)).toBeNull();
    expect(screen.queryByTestId('conversation-file-selection')).toBeNull();
  } finally {
    await dispose();
  }
});
