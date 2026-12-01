import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { DeviceEventEmitter, NativeModules } from 'react-native';
import { mountPhotoWorkspace } from '../testSupport/mountPhotoWorkspace';

jest.mock('react-native', () => {
  const runtime =
    jest.requireActual<typeof import('react-native')>('react-native');
  runtime.NativeModules.OpenAIProviderModule = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    listModels: jest.fn(async () => []),
    startResponse: jest.fn(),
    startPhotoResponse: jest.fn(),
    cancelResponse: jest.fn(),
    // This observer stands in for native dispatch only; it never claims to
    // consume a native slot or attest any enrolled retention authority.
    acknowledgePhotoTerminal: jest.fn(async () => false),
  };
  runtime.AppState.currentState = 'active';
  runtime.NativeModules.ConversationExecutionModule = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    protectedDataAvailable: jest.fn(async () => true),
  };
  return runtime;
});

jest.mock('../conversationDirectPhotoPorts', () => ({
  conversationDirectPhotoPorts: {
    hasPicker: jest.fn(() => true),
    pick: jest.fn(),
    authorization: jest.fn(),
    grant: jest.fn(),
  },
}));

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' },
  getGenericPassword: jest.fn(async () => false),
}));

jest.mock('../ConversationSavedRecaps', () => ({
  ConversationSavedRecaps: () => null,
}));

const native = NativeModules.OpenAIProviderModule;
const event = 'OpenAIProviderEvent';
const receipt = '56a217b9-7db5-475d-b60a-396042babb42';
const answer = 'Synthetic typed photo answer.';
const report = (id: string, packet: object) =>
  DeviceEventEmitter.emit(event, { requestId: id, packet });
const complete = (id: string) =>
  report(id, {
    type: 'completed',
    text: answer,
    toolCalls: [],
    continuationItems: [],
    photoTerminalReceipt: receipt,
  });

async function sendPhoto() {
  const priorCount = native.startPhotoResponse.mock.calls.length;
  await fireEvent.press(screen.getByRole('button', { name: '사진 첨부' }));
  await fireEvent.press(screen.getByTestId('rag-conversation-send'));
  await waitFor(() =>
    expect(native.startPhotoResponse).toHaveBeenCalledTimes(priorCount + 1),
  );
  const [, request] = native.startPhotoResponse.mock.lastCall;
  expect(request).toMatch(/^photo-reply:[0-9a-f]{32}$/u);
  return request as string;
}

beforeEach(() => jest.clearAllMocks());

test('the real app listener echoes once for the current mounted photo reply only', async () => {
  const f = await mountPhotoWorkspace();
  try {
    const id = await sendPhoto();
    const foreign = 'photo-reply:' + 'b'.repeat(32);
    await act(async () => {
      report(foreign, {
        type: 'completed',
        text: 'Foreign',
        photoTerminalReceipt: receipt,
      });
      report(id, { type: 'text_delta', text: answer });
      complete(id);
    });
    await screen.findByText(answer);
    await act(async () => complete(id));
    expect(native.acknowledgePhotoTerminal).toHaveBeenCalledTimes(1);
    expect(native.acknowledgePhotoTerminal).toHaveBeenCalledWith(id, receipt);
    expect((await f.read())?.rows).toEqual([
      expect.objectContaining({ id, answer, directPhoto: true }),
    ]);
  } finally {
    await f.close();
  }
});

test('the mounted listener denies its echo when the committed reply was deleted before readback', async () => {
  const f = await mountPhotoWorkspace(undefined, true);
  try {
    const id = await sendPhoto();
    await act(async () => complete(id));
    expect(f.session()?.currentDisplayMessages).toContainEqual(
      expect.objectContaining({ directPhotoTurnId: id, content: answer }),
    );
    expect((await f.read())?.rows).toEqual([]);
    expect(native.acknowledgePhotoTerminal).not.toHaveBeenCalled();
  } finally {
    await f.close();
  }
});

test.each(['stop', 'replacement'] as const)(
  'the actual receiver does not acknowledge a caption after %s',
  async transition => {
    const f = await mountPhotoWorkspace();
    try {
      const id = await sendPhoto();
      expect(f.pendingID()).toBe(id);
      if (transition === 'stop')
        await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
      else await f.replace();
      await act(async () => {
        report(id, { type: 'text_delta', text: answer });
        complete(id);
      });
      expect(native.acknowledgePhotoTerminal).not.toHaveBeenCalled();
      expect(screen.queryByText(answer)).toBeNull();
      expect((await f.read())?.rows ?? []).toEqual([]);
    } finally {
      await f.close();
    }
  },
);

test.each([
  'same-owner',
  'lock-then-unlock',
  'replacement',
  'missing-bridge',
  'sign-out',
  'stop',
] as const)('held write and terminal acknowledgment: %s', async mode => {
  let release!: () => void;
  let entered!: () => void;
  const held = new Promise<void>(res => {
    release = res;
  });
  const writing = new Promise<void>(res => {
    entered = res;
  });
  const bridge = NativeModules.ConversationExecutionModule;
  if (mode === 'missing-bridge')
    delete NativeModules.ConversationExecutionModule;
  const f = await mountPhotoWorkspace(async () => {
    entered();
    await held;
  });
  try {
    const id = await sendPhoto();
    await act(async () => {
      report(id, { type: 'text_delta', text: answer });
      complete(id);
    });
    await writing;
    expect(native.acknowledgePhotoTerminal).not.toHaveBeenCalled();
    if (mode === 'lock-then-unlock')
      await act(async () => {
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: false,
        });
        DeviceEventEmitter.emit('ConversationExecutionChanged', {
          kind: 'protectedData',
          available: true,
        });
      });
    if (mode === 'replacement') await f.replace();
    if (mode === 'sign-out') await f.retire();
    if (mode === 'stop')
      await fireEvent.press(screen.getByTestId('rag-conversation-cancel'));
    await act(async () => release());
    if (mode === 'same-owner') {
      expect(await screen.findByText(answer)).toBeTruthy();
      await waitFor(() =>
        expect(native.acknowledgePhotoTerminal).toHaveBeenCalledTimes(1),
      );
      expect((await f.read())?.rows).toEqual([
        expect.objectContaining({ id, answer, directPhoto: true }),
      ]);
    } else {
      expect(native.acknowledgePhotoTerminal).not.toHaveBeenCalled();
    }
  } finally {
    release();
    NativeModules.ConversationExecutionModule = bridge;
    await f.close();
  }
});

test.each(['settlement', 'stop'] as const)(
  'a stored caption keeps its native photo writer in flight until %s',
  async mode => {
    let settle!: (accepted: boolean) => void;
    native.acknowledgePhotoTerminal.mockImplementationOnce(
      () =>
        new Promise<boolean>(resolve => {
          settle = resolve;
        }),
    );
    const f = await mountPhotoWorkspace();
    try {
      const id = await sendPhoto();
      await act(async () => complete(id));
      await waitFor(() =>
        expect(native.acknowledgePhotoTerminal).toHaveBeenCalledWith(
          id,
          receipt,
        ),
      );
      expect(screen.getByTestId('rag-conversation-cancel')).toBeTruthy();
      expect((await f.read())?.rows).toEqual([
        expect.objectContaining({ id, answer, directPhoto: true }),
      ]);
      if (mode === 'stop') {
        await fireEvent(
          screen.getByTestId('rag-conversation-cancel'),
          'composerPress',
        );
        expect(native.cancelResponse).toHaveBeenCalledWith(id);
      }
      await act(async () => settle(true));
      await waitFor(() =>
        expect(screen.queryByTestId('rag-conversation-cancel')).toBeNull(),
      );
      expect((await f.read())?.rows).toEqual([
        expect.objectContaining({ id, answer, directPhoto: true }),
      ]);
    } finally {
      settle?.(false);
      await f.close();
    }
  },
);
