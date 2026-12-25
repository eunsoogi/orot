import { cleanup } from '@testing-library/react-native';
import { Alert } from 'react-native';
import { fileModel, mockSourceReady } from './composerDocumentChoices';
import { mockDirectPhotoAppState } from './mockDirectPhotoAppState';
import { unsentMessageScreen } from './unsentMessageScreen';

/** The Conversation screen of a phone that can be left, locked and unlocked. */
export async function composerDocumentScreen(
  ...models: Parameters<typeof unsentMessageScreen>
) {
  // The screen connects to the phone as it mounts, so the phone comes first.
  const app = mockDirectPhotoAppState();
  const f = await unsentMessageScreen(...models);
  f.store.directPhotoDrafts.connect();
  jest.spyOn(Alert, 'alert').mockImplementation(() => {});
  mockSourceReady.mockReset().mockResolvedValue(true);
  return {
    ...f,
    app,
    async change(model: string) {
      f.chooseModel(model);
      fileModel(model);
      await f.changeRevision();
      await f.synchronize();
    },
    async dispose() {
      // Subscriptions of the screen end before the phone they listen to is gone.
      await cleanup();
      f.close();
      app.restore();
    },
  };
}
