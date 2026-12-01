import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { Alert } from 'react-native';
import {
  createConversationPhotoRetentionReview,
  conversationPhotoRetentionReview,
} from '../../storage/conversationPhotoRetentionReview';
import { resolvePhotoRetentionReviewOwner } from '../../ragConversation/resolvePhotoRetentionReviewOwner';
import { createNativeProtectedDataWitness } from '../../storage/nativeProtectedData';
import { SettingsPhotoRetentionSection } from '../SettingsPhotoRetentionSection';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('../../ragConversation/resolvePhotoRetentionReviewOwner');
jest.mock('../../storage/nativeProtectedData');

const identity = {
  providerId: 'chatgpt-plan:synthetic-account:photo-model',
  modelId: 'photo-model',
  recipient: 'Synthetic recipient',
  authorityGeneration: 'a'.repeat(64),
  credentialEpoch: 'b'.repeat(64),
};
const generation = 'c'.repeat(64);
const toggleId = 'settings-photo-retention-toggle';

function fixture() {
  let data: unknown;
  const persistence = {
    read: jest.fn(async () => data),
    write: jest.fn(async (record: object) => {
      data = record;
    }),
  };
  return {
    persistence,
    review: createConversationPhotoRetentionReview(
      persistence,
      () => generation,
    ),
  };
}

test('no record and an unrelated current receipt deny retention review; revocation survives reopening', async () => {
  const { review, persistence } = fixture();
  const owner = { identity, current: () => true };
  await expect(review.read(owner)).resolves.toBeNull();
  await expect(review.approve(owner)).resolves.toBe(true);
  await expect(review.read(owner)).resolves.toBe(generation);
  for (const change of [
    { modelId: 'other-model' },
    { credentialEpoch: 'd'.repeat(64) },
    { authorityGeneration: 'e'.repeat(64) },
  ]) {
    await expect(
      review.read({ ...owner, identity: { ...identity, ...change } }),
    ).resolves.toBeNull();
  }
  await expect(review.revoke()).resolves.toBe(true);
  const reopened = createConversationPhotoRetentionReview(persistence);
  await expect(reopened.read(owner)).resolves.toBeNull();
});

test('a route retired during the pending device write leaves no review after reopening', async () => {
  const { review, persistence } = fixture();
  const write = persistence.write.getMockImplementation()!;
  let current = true;
  persistence.write.mockImplementationOnce(async record => {
    await write(record);
    current = false;
  });
  const owner = { identity, current: () => current };
  await expect(review.approve(owner)).resolves.toBe(false);
  expect(persistence.write).toHaveBeenLastCalledWith({
    version: 1,
    status: 'revoked',
  });
  const reopened = createConversationPhotoRetentionReview(persistence);
  await expect(
    reopened.read({ ...owner, current: () => true }),
  ).resolves.toBeNull();
});

test.each(['confirm', 'cancel', 'leave and return'] as const)(
  'only the current mounted Settings confirmation saves the review (%s)',
  async action => {
    const { review, persistence } = fixture();
    const methods = [
      jest
        .spyOn(conversationPhotoRetentionReview, 'read')
        .mockImplementation(review.read),
      jest
        .spyOn(conversationPhotoRetentionReview, 'approve')
        .mockImplementation(review.approve),
      jest
        .spyOn(conversationPhotoRetentionReview, 'revoke')
        .mockImplementation(review.revoke),
    ];
    const alert = jest.spyOn(Alert, 'alert').mockImplementation(() => {});
    let current = true;
    let changed = () => {};
    const ownership = {
      isCurrent: () => current,
      subscribe(listener: () => void) {
        changed = listener;
        return () => {};
      },
    };
    jest
      .mocked(resolvePhotoRetentionReviewOwner)
      .mockImplementation(async signal => ({
        identity,
        current: () => !signal.aborted,
        subscribe: () => () => {},
      }));
    jest.mocked(createNativeProtectedDataWitness).mockReturnValue({
      isForeground: () => true,
      confirmAvailable: async () => true,
      readAvailability: async () => true,
      subscribeToLoss: () => () => {},
    });
    const view = await render(
      <SettingsPhotoRetentionSection ownership={ownership} />,
    );
    try {
      expect((await screen.findByTestId(toggleId)).props.value).toBe(false);
      await fireEvent(screen.getByTestId(toggleId), 'valueChange', true);
      expect(persistence.write).not.toHaveBeenCalled();
      const confirm = alert.mock.lastCall?.[2]?.[1]?.onPress;
      expect(confirm).toBeDefined();
      if (action === 'leave and return') {
        await act(() => {
          current = false;
          changed();
        });
        await act(() => {
          current = true;
          changed();
        });
      }
      if (action !== 'cancel') await act(() => confirm?.());
      if (action === 'confirm') {
        await waitFor(() =>
          expect(screen.getByTestId(toggleId).props.value).toBe(true),
        );
        await fireEvent(screen.getByTestId(toggleId), 'valueChange', false);
        await waitFor(() =>
          expect(screen.getByTestId(toggleId).props.value).toBe(false),
        );
        expect(persistence.write).toHaveBeenLastCalledWith({
          version: 1,
          status: 'revoked',
        });
      } else {
        expect(persistence.write).not.toHaveBeenCalled();
      }
    } finally {
      await view.unmount();
      alert.mockRestore();
      methods.forEach(mock => mock.mockRestore());
    }
  },
);
