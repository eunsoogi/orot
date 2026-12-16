import { installConsentFingerprint } from '../../../test-support/consentFingerprint';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { installOverviewNativeSceneFixture } from '../../routes/overview/testSupport/overviewNativeSceneFixture';
import * as canonical from '../../storage/canonicalEvidenceOwner';
import { ownedConversationMaterialFixture } from './ownedPossibilityFixture';

/** Keep the real encrypted-store adapter's read guards around synthetic SQLite.
 * The test double stands in for UIKit only and accepts no report text. */
export async function conversationShareFixture(pattern = false) {
  const f = await ownedConversationMaterialFixture(pattern);
  const owner = jest
    .spyOn(canonical, 'currentCanonicalEvidenceOwner')
    .mockReturnValue(f.protectedDatabase);
  const restoreDigest = installConsentFingerprint();
  const generation = jest.fn(
    async (): Promise<string | null> => '61126776-ad2e-4db6-83d7-f54e11ba355d',
  );
  const scene = installOverviewNativeSceneFixture({
    encounterProtectedDataGeneration: generation,
    protectedDataAvailable: async () => true,
  });
  const token = '04240686-b994-4373-a207-c6417ac47f82';
  const native = {
    prepare: jest.fn(async (_selection: unknown) => token),
    present: jest.fn(async (_token: string, _digest: string) => 'cancelled'),
    retire: jest.fn(),
  };
  const restore = installNativeModule('OrotConversationMaterialShare', native);
  return {
    ...f,
    owner,
    native,
    scene,
    generation,
    token,
    close() {
      restore();
      scene.restore();
      restoreDigest();
      owner.mockRestore();
      f.close();
    },
  };
}
