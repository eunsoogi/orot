import type {
  LanguageModelProvider,
  LanguageModelRequest,
  LanguageModelResponse,
  ToolCall,
} from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleFoundationModelsNativeBridge,
  type AppleNativeStreamPacket,
} from '@orot/provider-apple';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import {
  createProvider,
  FakeBridge,
} from '../../../../../packages/provider-openai/__tests__/tool-calling.test-support';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import type {
  ApiHttpRequest,
  ApiHttpStreamPacket,
} from '../../providers/apiKey/apiKeyProviderTypes';
import {
  jsonBody,
  syntheticAnthropicKey,
  syntheticGeminiKey,
} from '../../providers/apiKey/testSupport/syntheticApiHttp';
import {
  streamFrame,
  textFrames,
  toolReply,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { firstEvidenceAnswer, reply } from './streamedEvidenceFixture';

export const routes = [
  'ChatGPT',
  'Claude',
  'Gemini',
  'Apple Intelligence',
  'Private Cloud Compute',
] as const;
export type Route = (typeof routes)[number];
const answer = reply('grounded', ['evidence']);
// The opening request starts a grounded answer with no evidence. Only the
// closed answer kind and the start of the discarded prose ever arrive.
const opening = firstEvidenceAnswer('grounded').chunks;

type Transport = {
  provider: LanguageModelProvider;
  wires: () => readonly unknown[];
  /** Requests whose output stopped before the vendor's terminal event. */
  cancelled: readonly number[];
};

/** Exercise real provider conversion. Only the HTTP and native endpoints
 * are scripted, and assertions see request bodies without HTTP headers.
 * With an ungrounded opening, request 0 streams that answer and every
 * scripted call moves one request later. */
export function periodLookupTransport(
  route: Route,
  calls: readonly ToolCall[],
  ungroundedOpening = false,
): Transport {
  const cancelled: number[] = [];
  const opens = (index: number) => ungroundedOpening && index === 0;
  const callAt = (index: number) => calls[index - (ungroundedOpening ? 1 : 0)];
  if (route === 'ChatGPT') {
    const bridge = new FakeBridge(async (requestId, target, index) => {
      const call = callAt(index);
      if (opens(index)) {
        for (const text of opening.slice(0, 2))
          target.emit({ requestId, type: 'text_delta', text });
      } else if (call) {
        target.emit({
          requestId,
          type: 'completed',
          text: '',
          toolCalls: [{ ...call, arguments: JSON.stringify(call.arguments) }],
        });
      } else {
        target.emit({ requestId, type: 'text_delta', text: answer.text });
        target.emit({ requestId, type: 'completed', text: answer.text });
      }
    });
    const cancel = bridge.cancelResponse.bind(bridge);
    bridge.cancelResponse = requestId => {
      cancel(requestId);
      cancelled.push(bridge.started.findIndex(s => s.requestID === requestId));
    };
    return {
      provider: createProvider(bridge),
      wires: () => bridge.started.map(entry => entry.request),
      cancelled,
    };
  }
  if (route === 'Apple Intelligence' || route === 'Private Cloud Compute') {
    const native = new FakeNativeBridge();
    const sent: ReturnType<typeof serializeAppleRequest>[] = [];
    const receive = (request: LanguageModelRequest): LanguageModelResponse => {
      const call = callAt(sent.length);
      sent.push(serializeAppleRequest(request));
      return call
        ? { text: '', finishReason: 'tool_calls', toolCalls: [call] }
        : answer;
    };
    const bridge: AppleFoundationModelsNativeBridge = {
      getAvailability: () => native.getAvailability(),
      cancel: id => native.cancel(id),
      async generate(request) {
        return receive(request);
      },
      async *stream(request): AsyncGenerator<AppleNativeStreamPacket> {
        const index = sent.length;
        if (!opens(index)) {
          yield { type: 'completed', response: receive(request) };
          return;
        }
        sent.push(serializeAppleRequest(request));
        try {
          yield { type: 'snapshot', text: opening[0]! };
          yield { type: 'snapshot', text: opening.slice(0, 2).join('') };
          yield { type: 'snapshot', text: opening.join('') };
        } finally {
          // The app releases an unfinished native stream on iterator return.
          cancelled.push(index);
        }
      },
    };
    return {
      provider: new AppleFoundationModelsProvider(
        bridge,
        route === 'Apple Intelligence' ? 'on-device' : 'private-cloud-compute',
      ),
      wires: () => sent,
      cancelled,
    };
  }
  const claude = route === 'Claude';
  const id = claude ? 'anthropic-api' : 'gemini-api';
  // Schema-bound turns stream so the runtime can read the answer kind early,
  // while required lookups complete in one response. Both share one script.
  const sent: unknown[] = [];
  const next = (request: ApiHttpRequest) => {
    const call = callAt(sent.length);
    sent.push(jsonBody(request));
    return call;
  };
  const provider = createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor(id)!,
    modelId: 'synthetic-model',
    modelDisplayName: 'Synthetic',
    requestKey: async () =>
      claude ? syntheticAnthropicKey : syntheticGeminiKey,
    transport: async request => {
      const call = next(request);
      return {
        status: 200,
        json: call ? toolReply(id, call).json : completedText(claude),
      };
    },
    async *streamTransport(request): AsyncGenerator<ApiHttpStreamPacket> {
      const index = sent.length;
      const call = next(request);
      if (opens(index)) {
        let ended = false;
        try {
          for (const frame of textFrames(id, opening, 'pending'))
            yield streamFrame(frame);
          ended = true;
        } finally {
          if (!ended) cancelled.push(index);
        }
        return;
      }
      const frames = call
        ? toolReply(id, call).frames
        : textFrames(id, [answer.text]);
      for (const frame of frames) yield streamFrame(frame);
      yield { type: 'end' };
    },
  });
  return { provider, wires: () => sent, cancelled };
}

function completedText(claude: boolean) {
  if (claude)
    return {
      type: 'message',
      stop_reason: 'end_turn',
      content: [{ type: 'text', text: answer.text }],
    };
  const parts = [{ text: answer.text }];
  return {
    candidates: [{ finishReason: 'STOP', content: { role: 'model', parts } }],
  };
}
