import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { useInferenceConsent } from '../../agent/execution/useInferenceConsent';
import {
  getGenericPassword,
  setGenericPassword,
  STORAGE_TYPE,
} from 'react-native-keychain';
import { providerSelectionStore } from '../../providers/selection/keychainSelectionStore';
import { openLocalStorage } from '../../storage/secureDatabase';
import {
  fixture,
  harness,
  recordingId,
} from '../__fixtures__/longReviewHarness';
import { EncounterReviewPanel } from '../EncounterReviewPanel';
import { reviewCopy } from '../strings';
import { consent } from '../__fixtures__/sqliteReview';

jest.mock('../../agent/execution/useInferenceConsent', () => ({
  useInferenceConsent: jest.fn(),
}));
jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'synthetic' },
  STORAGE_TYPE: { AES_GCM_NO_AUTH: 'KeystoreAESGCM_NoAuth' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../storage/secureDatabase', () => ({
  openLocalStorage: jest.fn(),
  openLocalAgentMemoryDatabase: jest.fn(),
}));
jest.mock('../../aiFeatures/integration/provider', () => ({
  resolveSelectedAiProvider: jest.fn(),
}));
jest.mock('../../ragConversation/conversationExecutionNative', () => ({
  conversationExecutionNative: jest.fn(),
}));

test('a long review cannot adopt a newer selection after its initial protected read', async () => {
  const review = await harness(9);
  const selection = await providerSelectionStore.load();
  if (!selection) throw new Error('Synthetic selection missing.');
  jest.mocked(providerSelectionStore.load).mockRestore();
  // Exercise the real selection epoch across both Keychain writes.
  jest.mocked(providerSelectionStore.liveWitness).mockRestore();
  const keychain = {
    username: 'synthetic',
    service: 'synthetic',
    password: JSON.stringify(selection),
    storage: STORAGE_TYPE.AES_GCM_NO_AUTH,
  };
  jest.mocked(getGenericPassword).mockImplementation(async () => keychain);
  jest.mocked(setGenericPassword).mockImplementation(async (_, password) => {
    keychain.password = password;
    return keychain;
  });
  jest
    .mocked(useInferenceConsent)
    .mockReturnValue({ consent, disclosureSheet: null });
  const ui = await render(
    <EncounterReviewPanel
      sourceId={recordingId}
      disabled={false}
      onInteractionChange={() => undefined}
    />,
  );
  await screen.findByText(reviewCopy.idle);
  const storage = jest.mocked(openLocalStorage);
  const repository = await storage();
  let entered!: () => void;
  let release!: () => void;
  const blocked = new Promise<void>(resolve => {
    entered = resolve;
  });
  const held = new Promise<void>(resolve => {
    release = resolve;
  });
  storage.mockImplementationOnce(async () => {
    entered();
    await held;
    return repository;
  });
  try {
    await fireEvent.press(screen.getByTestId('encounter-start'));
    await screen.findByText(reviewCopy.running);
    await blocked;
    // The same final IDs do not make the first Start current again.
    const replacement = { ...selection, modelId: 'replacement' };
    await providerSelectionStore.save(replacement);
    await expect(providerSelectionStore.load()).resolves.toEqual(replacement);
    await providerSelectionStore.save(selection);
    await expect(providerSelectionStore.load()).resolves.toEqual(selection);
    release();
    await waitFor(() =>
      expect(screen.getByTestId('encounter-status')).not.toHaveTextContent(
        reviewCopy.running,
      ),
    );
    expect(review.calls()).toBe(0);
    expect(screen.getByText(reviewCopy.unavailable)).toBeTruthy();
    expect(screen.queryByTestId('encounter-save')).toBeNull();
    expect(await fixture.rows()).toEqual([]);

    // An explicit Start made under the new epoch still reads the last page.
    await fireEvent.press(screen.getByTestId('encounter-start'));
    expect(await screen.findByTestId('encounter-text-candidate-0')).toHaveProp(
      'value',
      review.final.text,
    );
    expect(screen.getByTestId('encounter-save')).toBeTruthy();
    expect(review.calls()).toBe(2);
    expect(await fixture.rows()).toEqual([]);
  } finally {
    release();
    await ui.unmount();
    review.controller.dispose();
  }
});
