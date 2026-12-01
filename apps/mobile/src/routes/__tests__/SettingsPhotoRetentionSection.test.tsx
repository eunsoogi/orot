import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { NativeModules } from 'react-native';
import { createConversationPhotoRetentionReview } from '../../storage/conversationPhotoRetentionReview';
import { SettingsPhotoRetentionSection } from '../SettingsPhotoRetentionSection';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device-only' },
  getGenericPassword: jest.fn(),
  setGenericPassword: jest.fn(),
}));
jest.mock('react-native', () => {
  const actual = jest.requireActual('react-native');
  const React = jest.requireActual('react') as typeof import('react');
  const descriptors = Object.getOwnPropertyDescriptors(actual);
  return Object.defineProperties(
    {},
    {
      ...descriptors,
      requireNativeComponent: {
        configurable: true,
        value: (name: string) => {
          if (name !== 'OwnedPhotoSettingsAnchor')
            return actual.requireNativeComponent(name);
          return function SettingsAnchor({
            routeToken,
            onAnchorReady,
          }: {
            routeToken: string;
            onAnchorReady: (event: { nativeEvent: { token: string } }) => void;
          }) {
            const moved = React.useRef(onAnchorReady);
            moved.current = onAnchorReady;
            React.useEffect(
              () => moved.current({ nativeEvent: { token: routeToken } }),
              [routeToken],
            );
            return null;
          };
        },
      },
    },
  );
});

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
  'the stock switch follows only native seal readback (%s)',
  async action => {
    let current = true;
    let changed = () => {};
    let finish: (approved: boolean) => void = () => {};
    let state: 'on' | 'off' = 'off';
    const bridge = {
      photoRetentionSettingsState: jest.fn(async () => state),
      confirmPhotoRetentionSettings: jest.fn(
        (_token: string) =>
          new Promise<boolean>(resolve => {
            finish = resolve;
          }),
      ),
      revokePhotoRetentionSettings: jest.fn(async () => {
        state = 'off';
        return true;
      }),
      retirePhotoRetentionSettings: jest.fn(),
    };
    const ownership = {
      isCurrent: () => current,
      subscribe(listener: () => void) {
        changed = listener;
        return () => {};
      },
    };
    const previous = NativeModules.OwnedColdPhotoDisplayModule;
    NativeModules.OwnedColdPhotoDisplayModule = bridge;
    const view = await render(
      <SettingsPhotoRetentionSection ownership={ownership} />,
    );
    try {
      expect((await screen.findByTestId(toggleId)).props.value).toBe(false);
      await fireEvent(screen.getByTestId(toggleId), 'valueChange', true);
      expect(bridge.confirmPhotoRetentionSettings).toHaveBeenCalledTimes(1);
      const initial = bridge.confirmPhotoRetentionSettings.mock.calls[0]?.[0];
      if (action === 'leave and return') {
        await act(() => {
          current = false;
          changed();
        });
        expect(bridge.retirePhotoRetentionSettings).toHaveBeenCalledWith(
          initial,
        );
        await act(() => {
          current = true;
          changed();
        });
      }
      if (action === 'confirm') state = 'on';
      await act(() => finish(action !== 'cancel'));
      expect((await screen.findByTestId(toggleId)).props.value).toBe(
        action === 'confirm',
      );
      if (action === 'confirm') {
        await fireEvent(screen.getByTestId(toggleId), 'valueChange', false);
        await waitFor(() =>
          expect(screen.getByTestId(toggleId).props.value).toBe(false),
        );
        expect(bridge.revokePhotoRetentionSettings).toHaveBeenCalledWith(
          initial,
        );
      }
    } finally {
      await view.unmount();
      NativeModules.OwnedColdPhotoDisplayModule = previous;
    }
  },
);

test('an unavailable canonical connection does not prevent durable revocation', async () => {
  let canonical = false;
  let tombstone = false;
  const bridge = {
    photoRetentionSettingsState: jest.fn(async () =>
      canonical ? (tombstone ? 'off' : 'on') : 'unavailable',
    ),
    confirmPhotoRetentionSettings: jest.fn(),
    revokePhotoRetentionSettings: jest.fn(async (_token: string) => {
      expect(canonical).toBe(false);
      tombstone = true;
      return true;
    }),
    retirePhotoRetentionSettings: jest.fn(),
  };
  const ownership = { isCurrent: () => true, subscribe: () => () => {} };
  const previous = NativeModules.OwnedColdPhotoDisplayModule;
  NativeModules.OwnedColdPhotoDisplayModule = bridge;
  let view: Awaited<ReturnType<typeof render>> | undefined;
  try {
    view = await render(
      <SettingsPhotoRetentionSection ownership={ownership} />,
    );
    await fireEvent.press(
      await screen.findByRole('button', { name: '사진 보관 동의 철회' }),
    );
    expect(
      await screen.findByText('사진 보관 동의를 철회했어요.'),
    ).toBeTruthy();
    expect(bridge.revokePhotoRetentionSettings).toHaveBeenCalledTimes(1);
    await view.unmount();
    canonical = true;
    view = await render(
      <SettingsPhotoRetentionSection ownership={ownership} />,
    );
    expect((await screen.findByTestId(toggleId)).props.value).toBe(false);
    expect(bridge.confirmPhotoRetentionSettings).not.toHaveBeenCalled();
  } finally {
    await view?.unmount();
    NativeModules.OwnedColdPhotoDisplayModule = previous;
  }
});
