const eventName = 'OpenAIProviderEvent';
const account = 'oaiapp_synthetic_account_1';
const reply = 'photo-reply:' + 'a'.repeat(32);
const foreignReply = 'photo-reply:' + 'b'.repeat(32);
const text = 'Synthetic typed response text.';
const receipt = '56a217b9-7db5-475d-b60a-396042babb42';
const jpegBase64 =
  '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAAoHBwgHBgoICAgLCgoLDhgQDg0NDh0VFhEYIx8lJCIfIiEmKzcvJik0KSEiMEExNDk7Pj4+JS5ESUM8SDc9Pjv/2wBDAQoLCw4NDhwQEBw7KCIoOzs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozs7Ozv/wAARCAAIABADASIAAhEBAxEB/8QAFgABAQEAAAAAAAAAAAAAAAAAAAcI/8QAFBABAAAAAAAAAAAAAAAAAAAAAP/EABQBAQAAAAAAAAAAAAAAAAAAAAD/xAAUEQEAAAAAAAAAAAAAAAAAAAAA/9oADAMBAAIRAxEAPwCMtmAD/9k=';

jest.mock('react-native-keychain', () => ({
  ACCESSIBLE: { WHEN_UNLOCKED_THIS_DEVICE_ONLY: 'device' },
  getGenericPassword: jest.fn(async () => false),
}));
jest.mock('@orot/provider-openai', () =>
  jest.requireActual('../../../../../packages/provider-openai/src'),
);

function ownerFixture() {
  jest.resetModules();
  const rn = require('react-native') as typeof import('react-native');
  const nativeStarted = gate();
  const native = {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    listModels: jest.fn(async () => []),
    startResponse: jest.fn(),
    cancelResponse: jest.fn(),
    startPhotoResponse: jest.fn(() => nativeStarted.open()),
    acknowledgePhotoTerminal: jest.fn(async () => false),
  };
  rn.NativeModules.OpenAIProviderModule = native;
  const openai = require('../openai') as typeof import('../openai');
  const providerPackage =
    require('@orot/provider-openai') as typeof import('@orot/provider-openai');
  const provider = openai.createOpenAIPlanProvider(account, {
    slug: 'synthetic-local-model',
    displayName: 'Synthetic',
    supportsDirectPhoto: true,
  });
  const photo = providerPackage.chatGPTPlanDirectPhoto(provider);
  if (!photo) throw new Error('Expected the real direct-photo transport.');
  const control = new AbortController();
  let current = true;
  let acknowledge: (() => Promise<void>) | undefined;
  const completion = photo.send({
    text: 'Synthetic author caption',
    jpegBase64,
    localReplyId: reply,
    onTerminalAcknowledgement: callback => {
      acknowledge = callback;
    },
    signal: control.signal,
    isCurrent: () => current,
  });
  const publish = (requestId: string, packet: object) =>
    rn.DeviceEventEmitter.emit(eventName, { requestId, packet });
  const terminal = (requestId = reply, content = text) =>
    publish(requestId, {
      type: 'completed',
      text: content,
      toolCalls: [],
      continuationItems: [],
      photoTerminalReceipt: receipt,
    });
  return {
    native,
    nativeStarted,
    acknowledge: () => acknowledge?.(),
    completion,
    terminal,
    publish,
    stop: () => control.abort(),
    revoke: () => {
      current = false;
    },
  };
}

function gate() {
  let open!: () => void;
  const wait = new Promise<void>(resolve => {
    open = resolve;
  });
  return { open, wait };
}

test.each(['split preview', 'no preview'] as const)(
  'the actual owned photo listener echoes only its admitted native terminal with %s',
  async preview => {
    const f = ownerFixture();
    try {
      await f.nativeStarted.wait;
      expect(f.native.startPhotoResponse).toHaveBeenCalledWith(
        {
          model: 'synthetic-local-model',
          directPhoto: { text: 'Synthetic author caption', jpegBase64 },
        },
        reply,
        account,
      );
      f.terminal(foreignReply);
      f.publish(foreignReply, {
        requestId: reply,
        type: 'completed',
        text: 'Wrong owner',
        photoTerminalReceipt: receipt,
      });
      if (preview === 'split preview') {
        f.publish(reply, { type: 'text_delta', text: text.slice(0, 10) });
        f.publish(reply, { type: 'text_delta', text: text.slice(10) });
      }
      f.terminal();
      await expect(f.completion).resolves.toBe(text);
      expect(f.native.acknowledgePhotoTerminal).not.toHaveBeenCalled();
      f.acknowledge();
      f.acknowledge();
      expect(f.native.acknowledgePhotoTerminal).toHaveBeenCalledTimes(1);
      expect(f.native.acknowledgePhotoTerminal).toHaveBeenCalledWith(
        reply,
        receipt,
      );
      expect(f.native.startResponse).not.toHaveBeenCalled();
    } finally {
      f.stop();
      await f.completion;
    }
  },
);

test.each([
  'stop',
  'revoke',
  'malformed',
  'duplicate',
  'legacy',
  'retired-after-typed-terminal',
] as const)(
  'the actual direct-photo receiver never acknowledges an inadmissible %s terminal',
  async cause => {
    const f = ownerFixture();
    try {
      await f.nativeStarted.wait;
      f.publish(reply, { type: 'text_delta', text });
      if (cause === 'stop') f.stop();
      if (cause === 'revoke') f.revoke();
      if (cause === 'legacy') f.publish(reply, { type: 'completed', text });
      else
        f.terminal(
          reply,
          cause === 'malformed' ? 'Different terminal text' : text,
        );
      if (cause === 'duplicate') f.terminal();
      await expect(f.completion).resolves.toBe(
        cause === 'duplicate' ||
          cause === 'legacy' ||
          cause === 'retired-after-typed-terminal'
          ? text
          : null,
      );
      if (cause === 'retired-after-typed-terminal') f.revoke();
      f.acknowledge();
      expect(f.native.acknowledgePhotoTerminal).not.toHaveBeenCalled();
    } finally {
      f.stop();
      await f.completion;
    }
  },
);
