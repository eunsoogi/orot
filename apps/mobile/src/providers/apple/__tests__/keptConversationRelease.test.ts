import type {
  LanguageModelProvider,
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import type { AppleFoundationModelsNativeBridge } from '@orot/provider-apple';
import { notifyLocalDataCleared } from '../../../storage/localDataClearEvents';
import {
  forLiveConversation,
  liveContextWitness,
  releaseLiveConversation,
} from '../../liveConversation';
import { keepAppleConversation } from '../keptConversationBridge';
import type { AppleNativeRequest } from '../schema';
import {
  conversationRequest,
  failure,
  first,
  keptConversation,
  reply,
  second,
} from '../testSupport/keptConversationFixture';

const saved = { id: 'saved', version: 1 };

/** The adapter methods that a live turn uses, over the scripted bridge. */
const providerOver = (
  bridge: AppleFoundationModelsNativeBridge,
): LanguageModelProvider =>
  ({
    releaseConversation: () => bridge.releaseConversation!(),
    continuesConversation: (id?: string) => bridge.continuesConversation!(id),
    generate: (
      request: LanguageModelRequest,
      options?: { conversation?: { id: string } },
    ) =>
      bridge.generate(
        request,
        'request',
        undefined,
        undefined,
        options?.conversation,
      ),
  }) as unknown as LanguageModelProvider;

describe('a turn that is still running when its conversation is released', () => {
  test.each([
    ['closed', releaseLiveConversation],
    ['removed with all local data', notifyLocalDataCleared],
  ])('answers without a kept session once it is %s', async (_, release) => {
    const kept = keptConversation();
    await kept.open();
    const provider = providerOver(kept.bridge);
    const turn = forLiveConversation(provider, saved);
    kept.script(reply(first.answer));
    await turn.generate(conversationRequest([], first.question));
    expect(turn.continuesConversation!()).toBe(true);

    release();
    expect(kept.release).toHaveBeenCalledTimes(1);
    kept.script(reply(second.answer));
    await turn.generate(conversationRequest([first], second.question));
    expect(turn.continuesConversation!()).toBe(false);
    expect(kept.bridge.continuesConversation!('saved:1')).toBe(false);
    expect(kept.sessions()).toEqual(['session-1']);
    expect(kept.plain).toHaveBeenCalledTimes(1);

    // The next turn of the opened conversation keeps its context as before.
    const next = forLiveConversation(provider, saved);
    await next.generate(conversationRequest([first], 'third question'));
    expect(next.continuesConversation!()).toBe(true);
  });

  test('keeps nothing for a request that the turn prepares after the release', async () => {
    const kept = keptConversation();
    await kept.open();
    const began = liveContextWitness();
    releaseLiveConversation();
    const late = forLiveConversation(
      providerOver(kept.bridge),
      saved,
      {},
      began,
    );
    await late.generate(conversationRequest([], first.question));
    expect(kept.sessions()).toEqual([]);
    expect(kept.plain).toHaveBeenCalledTimes(1);
  });
});

/** A native slot whose first request waits, then opens its session late. */
function slowNative(outcome: LanguageModelResponse | Error) {
  let held: string | undefined;
  let finish!: () => void;
  const waiting = new Promise<void>(resolve => {
    finish = resolve;
  });
  const wires: AppleNativeRequest[] = [];
  const generate = async (wire: AppleNativeRequest) => {
    wires.push(wire);
    if (wires.length === 1) await waiting;
    held = wire.kept!.session;
    if (wires.length > 1) return reply(second.answer);
    if (outcome instanceof Error) throw outcome;
    return outcome;
  };
  const plain = jest.fn(async () => reply('separate session'));
  const bridge = keepAppleConversation(
    {
      getAvailability: async () => ({
        status: 'available',
        keepsConversationSession: true,
      }),
      generate: plain,
      async *stream() {
        yield { type: 'completed', response: await plain() };
      },
      cancel: jest.fn(),
    } as unknown as AppleFoundationModelsNativeBridge,
    {
      generate,
      async *stream(wire) {
        try {
          yield { type: 'completed', response: await generate(wire) };
        } catch (error) {
          const { code, message } = error as { code: string; message: string };
          yield { type: 'error', code, message };
        }
      },
      release() {
        held = undefined;
      },
    },
  );
  return { bridge, wires, finish, held: () => held };
}

describe.each(['generate', 'stream'] as const)(
  'a release while the first %s of a turn runs',
  method => {
    async function answer(bridge: AppleFoundationModelsNativeBridge) {
      const request = conversationRequest([], first.question);
      const conversation = { id: 'saved:1' };
      if (method === 'generate')
        return bridge.generate(
          request,
          'request',
          undefined,
          undefined,
          conversation,
        );
      const packets = [];
      for await (const packet of bridge.stream(
        request,
        'request',
        undefined,
        undefined,
        undefined,
        conversation,
      ))
        packets.push(packet);
      const last = packets.at(-1)!;
      return last.type === 'completed' ? last.response : last;
    }

    test.each([
      [
        'fails and is asked again',
        failure('KEPT_SESSION_UNAVAILABLE'),
        'separate session',
      ],
      ['still completes', reply(first.answer), first.answer],
    ])(
      'leaves no session behind when that request %s',
      async (_, outcome, text) => {
        const native = slowNative(outcome);
        await native.bridge.getAvailability();
        const pending = answer(native.bridge);
        await Promise.resolve();
        native.bridge.releaseConversation!();
        native.finish();
        expect(await pending).toEqual(reply(text));
        expect(native.wires).toHaveLength(1);
        expect(native.held()).toBeUndefined();
        expect(native.bridge.continuesConversation!('saved:1')).toBe(false);
      },
    );
  },
);
