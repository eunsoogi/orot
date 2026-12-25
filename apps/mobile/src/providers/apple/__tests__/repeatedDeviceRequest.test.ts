import type { LanguageModelRequest } from '@orot/model-runtime';
import type { AppleNativeRequest } from '../schema-types';
import { installNativeModule } from '../../../../test-support/installNativeModule';

const response = { text: '{}', toolCalls: [], finishReason: 'complete' };
const call = { id: 'call', name: 'read', arguments: { query: 'dose' } };
const page: LanguageModelRequest = {
  messages: [
    { role: 'system', content: 'Read the page.' },
    { role: 'user', content: 'Synthetic page.' },
  ],
  tools: [{ name: 'read', inputSchema: { type: 'object', properties: {} } }],
};
const result = { excerpts: ['dose'] };
const continued: LanguageModelRequest = {
  ...page,
  messages: [
    ...page.messages,
    { role: 'assistant', content: '', toolCalls: [call] },
    { role: 'tool', toolCallId: call.id, result },
  ],
};
const link = {
  nativeToolCalls: [call],
  nativeToolResults: [{ toolCallId: call.id, result }],
};
const none = { nativeToolCalls: [], nativeToolResults: [] };

/** Runs against a synthetic native module and returns what each call received. */
async function sent(
  run: (modules: {
    bridge: typeof import('../nativeBridge').appleFoundationModelsNativeBridge;
    bind: typeof import('../encounterPageBinding').bindAppleEncounterPage;
    recap: typeof import('../recapRequest').recapTransformation;
  }) => Promise<unknown>,
) {
  const generate = jest.fn(async (_wire: AppleNativeRequest) => response);
  const generateEncounterPage = jest.fn(
    async (_wire: AppleNativeRequest) => response,
  );
  const restore = installNativeModule('AppleFoundationModelsModule', {
    addListener: jest.fn(),
    removeListeners: jest.fn(),
    generate,
    generateEncounterPage,
  });
  try {
    await jest.isolateModulesAsync(async () => {
      const native =
        require('../nativeBridge') as typeof import('../nativeBridge');
      const binding =
        require('../encounterPageBinding') as typeof import('../encounterPageBinding');
      const profile =
        require('../recapRequest') as typeof import('../recapRequest');
      await run({
        bridge: native.appleFoundationModelsNativeBridge,
        bind: binding.bindAppleEncounterPage,
        recap: profile.recapTransformation,
      });
    });
  } finally {
    restore();
  }
  return { generate, generateEncounterPage };
}

// Native compares the whole request with the one before it, and the page with the transcript.
test.each([
  ['the page itself', page, none],
  ['the result of its lookup', continued, link],
] as const)(
  'a transcript page sent once more marks itself and keeps %s',
  async (_name, request, lookup) => {
    const { generateEncounterPage } = await sent(async ({ bridge, bind }) => {
      for (const session of [undefined, 'repeat'] as const) {
        const wire = { ...request };
        bind(wire, {} as never, 0);
        await bridge.generate(wire, 'request', undefined, session);
      }
    });
    const [first, again] = generateEncounterPage.mock.calls.map(
      ([wire]) => wire,
    );
    expect(first).toMatchObject(lookup);
    expect(first).not.toHaveProperty('pageRepeat');
    expect(first!.prompt).toBe('user: Synthetic page.');
    // No native call waits for the result any more, so only the mark carries it.
    expect(again).toEqual({ ...first, ...none, pageRepeat: lookup });
  },
);

test('a recap sent once more resumes no native call', async () => {
  const { generate } = await sent(async ({ bridge, recap }) => {
    const provider = recap({
      id: 'synthetic',
      kind: 'language-model',
      displayName: 'Synthetic',
      capabilities: {
        inputTypes: ['text'],
        streaming: false,
        structuredOutput: false,
        toolCalling: true,
      },
      generate: async (request, options) => {
        await bridge.generate(
          request,
          'request',
          undefined,
          options?.repeated && 'repeat',
        );
        return { ok: true, value: response } as never;
      },
    });
    await provider.generate(continued);
    await provider.generate(continued, { repeated: true });
  });
  const [first, again] = generate.mock.calls.map(([wire]) => wire);
  expect(first).toMatchObject(link);
  expect(again).toEqual({ ...first, ...none });
  expect(again!.prompt).toContain('dose');
});
