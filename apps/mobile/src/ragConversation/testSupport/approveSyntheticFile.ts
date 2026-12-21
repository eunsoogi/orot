import { syntheticFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { conversationSelectedFilePorts as ports } from '../conversationSelectedFileAuthorization';
import { consumeVerifiedConversationFile } from '../conversationFileNativeModule';
export function approveSyntheticFile() {
  const witness = { current: () => true, subscribe: () => () => {} };
  jest
    .mocked(ports.authorization)
    .mockResolvedValue({ ...witness, selected: syntheticFileSelection() });
  jest.mocked(ports.grant).mockResolvedValue(witness);
  jest.mocked(ports.confirm).mockResolvedValue(true);
  jest.mocked(consumeVerifiedConversationFile).mockResolvedValueOnce({
    mediaType: 'text/plain',
    base64: 'SGVsbG8gd29ybGQ=',
    byteCount: 11,
    utf8Text: 'Hello world',
  });
}
