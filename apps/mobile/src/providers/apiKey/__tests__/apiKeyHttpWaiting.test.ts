import { NativeModules } from 'react-native';
import {
  conversationModelPhotoInput,
  type ConversationPhotoReply,
} from '../../../aiFeatures/integration/conversationModelPhotoInput';
import { syntheticDirectJPEG } from '../../../aiFeatures/integration/testSupport/directPhotoSendFixture';
import { fetchApiHttpTransport } from '../apiKeyHttp';
import { photoSelection } from '../testSupport/apiKeyPhotoSelection';

/**
 * A photo answer has no time limit on the app's side. The request goes through React
 * Native's own fetch down to the native networking module, where a `timeout` above zero
 * would become the limit of the iOS request. Nothing reaches a network here.
 */
const TEN_MINUTES = 600_000;
const nodeFetch = globalThis.fetch;
const nodeRequest = globalThis.XMLHttpRequest;
beforeEach(() => {
  Reflect.deleteProperty(globalThis, 'fetch');
  globalThis.XMLHttpRequest = jest.requireActual(
    'react-native/Libraries/Network/XMLHttpRequest',
  ).default;
  // Loading it installs React Native's fetch, which the app uses, as the global one.
  jest.isolateModules(() =>
    jest.requireActual('react-native/Libraries/Network/fetch'),
  );
  jest.useFakeTimers();
});
afterEach(() => {
  jest.useRealTimers();
  globalThis.fetch = nodeFetch;
  globalThis.XMLHttpRequest = nodeRequest;
});

test.each(['anthropic-api', 'gemini-api'] as const)(
  '%s photo requests set no time limit and stay open until the person skips',
  async id => {
    const networking = NativeModules.Networking;
    networking.sendRequest.mockClear();
    networking.abortRequest.mockClear();
    networking.sendRequest.mockImplementation(
      (_request: unknown, started: (requestId: number) => void) => started(1),
    );
    const { selected } = photoSelection(id, 'offline', true, {
      transport: () => fetchApiHttpTransport,
    });
    const photo = conversationModelPhotoInput(selected);
    if (photo.status !== 'supported') throw new Error(photo.status);
    const person = new AbortController();
    let reply: ConversationPhotoReply | undefined;
    photo
      .send({
        jpegBase64s: [syntheticDirectJPEG],
        prompt: 'synthetic',
        signal: person.signal,
        isCurrent: () => true,
      })
      .then(
        ended => (reply = ended),
        () => undefined,
      );
    await jest.advanceTimersByTimeAsync(TEN_MINUTES);
    expect(networking.sendRequest).toHaveBeenCalledTimes(1);
    expect(networking.sendRequest.mock.calls[0][0]).toMatchObject({
      method: 'POST',
      timeout: 0,
    });
    expect(networking.abortRequest).not.toHaveBeenCalled();
    expect(reply).toBeUndefined();

    person.abort();
    await jest.advanceTimersByTimeAsync(1);
    expect(networking.abortRequest).toHaveBeenCalledTimes(1);
    expect(reply).toEqual({ status: 'cancelled' });
  },
);
