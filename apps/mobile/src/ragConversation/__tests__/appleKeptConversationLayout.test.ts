import type {
  LanguageModelProvider,
  LanguageModelResponse,
} from '@orot/model-runtime';
import {
  AppleOnDeviceFoundationModelsProvider,
  type AppleFoundationModelsNativeBridge,
} from '@orot/provider-apple';
import { keepAppleConversation } from '../../providers/apple/keptConversationBridge';
import type { AppleNativeRequest } from '../../providers/apple/schema';
import { nativeLikeTokenCounter } from '../../providers/apple/testSupport/nativeLikeTokenCounter';
import { forLiveConversation } from '../../providers/liveConversation';
import { conversationA2UICatalog } from '../conversationA2UI';
import { runRagConversationTurn } from '../service';
import { fixture } from '../testSupport/conversationEnvelopeFixtures';

const answer = '천만에요.';
const layout = JSON.stringify({
  version: '1.0',
  createSurface: {
    surfaceId: 'orot:response:draft',
    catalogId: conversationA2UICatalog,
    components: [
      { id: 'root', component: 'Row', children: ['text'] },
      { id: 'text', component: 'Text', text: answer },
    ],
  },
});
const reply = (a2uiFrames?: readonly string[]): LanguageModelResponse => {
  const value = {
    answerKind: 'conversation',
    answer,
    ...(a2uiFrames && { a2uiFrames }),
  };
  const structuredOutput = { type: 'result', value, citations: [] };
  return {
    text: JSON.stringify(structuredOutput),
    structuredOutput,
    toolCalls: [],
    finishReason: 'complete',
  };
};

/** The kept on-device session over a native module that returns this reply. */
async function onDevice(response: LanguageModelResponse) {
  const wires: AppleNativeRequest[] = [];
  const refuse = async () => {
    throw new Error('The kept session must answer.');
  };
  const generate = async (wire: AppleNativeRequest) => {
    wires.push(wire);
    // The native session counts every reply, which shows that this one is not cut.
    return { ...response, outputTokenCount: 40 };
  };
  const provider = new AppleOnDeviceFoundationModelsProvider(
    keepAppleConversation(
      {
        getAvailability: async () => ({
          status: 'available',
          keepsConversationSession: true,
        }),
        generate: refuse,
        cancel() {},
      } as unknown as AppleFoundationModelsNativeBridge,
      {
        generate,
        async *stream(wire) {
          yield { type: 'completed', response: await generate(wire) };
        },
        release() {},
      },
    ),
    nativeLikeTokenCounter(),
  );
  await provider.getAvailability();
  return {
    wires,
    provider: forLiveConversation(provider, { id: 'layout', version: 1 }),
  };
}

function cloud(response: LanguageModelResponse): LanguageModelProvider {
  const { provider } = fixture().options.workflow;
  return {
    ...provider,
    generate: async () => ({ ok: true, value: response }),
    stream: undefined,
  };
}

async function shown(provider: LanguageModelProvider) {
  const { options } = fixture();
  const { execution } = options.workflow;
  return runRagConversationTurn(
    {
      ...options,
      question: '고마워요',
      loadCurrentEvidence: async () => ({
        batch: { items: [], coverage: [], conflicts: [] },
        chunks: [],
      }),
      workflow: {
        ...options.workflow,
        provider,
        execution: { ...execution, providerId: provider.id },
      },
    },
    { signal: new AbortController().signal },
  );
}

test.each([
  ['a valid layout', [layout], true],
  ['an unfinished layout', ['☐ 천만에요.', '{'], false],
  ['a reply without a layout', undefined, false],
] as const)(
  'a kept session and a cloud model show the same for %s',
  async (_name, frames, presented) => {
    const local = await onDevice(reply(frames));
    const result = await shown(local.provider);
    expect(result).toEqual(await shown(cloud(reply(frames))));
    expect(JSON.stringify(result)).toContain(answer);
    expect(JSON.stringify(result).includes('a2uiPresentation')).toBe(presented);
    // The session asks for the layout and does not limit it.
    const [wire] = local.wires;
    expect(wire!.kept!.base).toContain('a2uiFrames: list of string');
    expect(JSON.stringify(wire!.nativeResponseSchema)).toMatch(
      /"name":"a2uiFrames","schema":\{"kind":"array","item":\{"kind":"string"\}(?!,"maximumElements":0)/,
    );
  },
);
