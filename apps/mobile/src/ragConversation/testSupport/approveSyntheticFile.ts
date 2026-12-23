import { syntheticFileSelection } from '../../aiFeatures/integration/testSupport/selectedFileRouteFixture';
import { conversationSelectedFilePorts as ports } from '../conversationSelectedFileAuthorization';
import { consumeVerifiedConversationFile } from '../conversationFileNativeModule';

const witness = { current: () => true, subscribe: () => () => {} };
/** A live Settings consent to send the original. */
export const syntheticFileGrant = { transfer: 'original', ...witness } as const;
/** One verified synthetic TXT original with the text extracted on the device. */
export const syntheticFileRead = {
  status: 'available',
  contentHash: 'sha256:' + 'a'.repeat(64),
  sections: [{ text: 'Hello world' }],
  original: {
    mediaType: 'text/plain',
    base64: 'SGVsbG8gd29ybGQ=',
    byteCount: 11,
    utf8Text: 'Hello world',
  },
} as const;

/** Allows one file for a synthetic model that takes documents. Callers mock the
 * native module, the authorization ports and the local protection witness. */
export function approveSyntheticFile() {
  jest
    .mocked(ports.authorization)
    .mockResolvedValue({ ...witness, selected: syntheticFileSelection() });
  jest.mocked(ports.grant).mockResolvedValue(syntheticFileGrant);
  jest
    .mocked(consumeVerifiedConversationFile)
    .mockResolvedValueOnce(syntheticFileRead);
}
