import '../../../test-support/mocks/conversationExecution';
import '../../../test-support/mocks/readOnlyKeychain';
import { installNativeModule } from '../../../test-support/installNativeModule';
import { getGenericPassword } from '../../storage/deviceKeychain';
import { AppState } from 'react-native';
import { screen } from '@testing-library/react-native';
import { observeColdOverviewForTest } from '../../appEntry/coldOverviewTrace';
import { seedStartupSavedReport } from './testSupport/startupSavedReportSeed';
import { mountStartupPreview } from './testSupport/startupPreviewHarness';
import { installOverviewNativeSceneFixture } from './testSupport/overviewNativeSceneFixture';

test('the encrypted saved report settles without waiting for provider Keychain', async () => {
  const oldPhase = AppState.currentState;

  AppState.currentState = 'active';
  const restoreExecution = installNativeModule('ConversationExecutionModule', {
    protectedDataAvailable: async () => true,
    addListener: () => {},
    removeListeners: () => {},
  });
  const owner = new AbortController();
  const scene = installOverviewNativeSceneFixture();
  const seeded = await seedStartupSavedReport('possibility', owner.signal);
  let keyRead!: () => void;
  let releaseKey!: () => void;
  const observedKeychain = new Promise<'credential read blocked'>(resolve => {
    keyRead = () => resolve('credential read blocked');
  });
  const blocked = jest.mocked(getGenericPassword).mockImplementation(() => {
    keyRead();
    return new Promise(resolve => {
      releaseKey = () => resolve(false);
    });
  });
  blocked.mockClear();
  const receipts: string[] = [];
  const stopTrace = observeColdOverviewForTest(
    receipt =>
      receipts.push(`${receipt.lane}:${receipt.stage}:${receipt.outcome}`),
    () => performance.now(),
  );
  try {
    const pending = mountStartupPreview(seeded.database);
    const preview = await Promise.race([pending, observedKeychain]);
    if (preview === 'credential read blocked') {
      // Finish the test harness normally to release listeners after witnessing
      // the dependency. The credential call remains unneeded in the fixed path.
      releaseKey();
      await (await pending).unmount();
      throw new Error('Cold Overview entered the blocked Keychain read.');
    }
    try {
      // This models a native lookup that has not settled (not credentials
      // missing). The already-open protected archive is its own display owner.
      expect(blocked).not.toHaveBeenCalled();
      expect(
        await screen.findByTestId('overview-possibility-artifact'),
      ).toBeVisible();
      expect(receipts).toEqual(
        expect.arrayContaining([
          'savedReports:writer:completed',
          'savedReports:projection:completed',
          // How long it waited for the connection, and how long it read.
          'savedReports:wait:completed',
          'savedReports:run:completed',
          'savedReports:admission:completed',
          'possibility:read:ready',
        ]),
      );
    } finally {
      await preview.unmount();
    }
  } finally {
    stopTrace();
    owner.abort();
    seeded.close();
    scene.restore();
    blocked.mockReset();
    AppState.currentState = oldPhase;
    restoreExecution();
  }
});
