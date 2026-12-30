import type {
  LanguageModelProvider,
  LanguageModelRequest,
} from '@orot/model-runtime';
import { createChatGPTPlanProvider } from '@orot/provider-openai';
import { serializeAppleRequest } from '../../providers/apple/serializeRequest';
import { FakeBridge } from '../../../../../packages/provider-openai/__tests__/providerTestSupport';
import { createApiKeyLanguageModelProvider } from '../../providers/apiKey/apiKeyLanguageModelProvider';
import { apiKeyProviderDescriptor } from '../../providers/apiKey/apiKeyProviderRegistry';
import type { ApiKeyProviderId } from '../../providers/apiKey/apiKeyProviderTypes';
import {
  deliverPacket,
  observeBridge,
} from '../../providers/apiKey/testSupport/httpStreamBridge';
import {
  streamKey,
  streamFrame,
  textFrames,
  textReply,
  toolReply,
} from '../../providers/apiKey/testSupport/syntheticApiKeyStream';
import {
  evidenceWorkflow,
  firstEvidenceAnswer,
  lookup,
  reply,
  streamedEvidenceFixture,
  type EvidenceMode,
} from './streamedEvidenceFixture';

export const routes = [
  'ChatGPT',
  'anthropic-api',
  'gemini-api',
  'Apple Intelligence',
  'Private Cloud Compute',
] as const;
type Route = (typeof routes)[number];
type Observation = {
  events: string[];
  streamIds: string[];
  cancelled: string[];
  bodies: unknown[];
};

// No completion is available for a stopped generation. The deliberate late
// packet has the original ID, so a leaked listener would admit the wrong answer.
function plan(mode: EvidenceMode, seen: Observation) {
  const bridge = new FakeBridge(async (requestId, target) => {
    const request = target.started.at(-1)!.request;
    seen.streamIds.push(requestId);
    seen.bodies.push(request);
    if (
      request.toolChoice === 'required' ||
      (mode === 'direct' && target.started.length === 1)
    ) {
      if (request.toolChoice) seen.events.push('required');
      target.emit({
        requestId,
        type: 'completed',
        text: '',
        toolCalls: [{ ...lookup, arguments: JSON.stringify(lookup.arguments) }],
      });
      return;
    }
    const complete = (text: string) =>
      target.emit({ requestId, type: 'completed', text });
    if (target.started.length > 1) {
      complete(reply('grounded', ['evidence']).text);
      return;
    }
    if (mode === 'direct') throw new Error('Missing first tool call');
    const { chunks, response } = firstEvidenceAnswer(mode);
    for (const text of chunks.slice(0, 2))
      target.emit({ requestId, type: 'text_delta', text });
    seen.events.push('kind');
    if (mode === 'grounded' || mode === 'kind-only') return;
    seen.events.push('answer');
    target.emit({ requestId, type: 'text_delta', text: chunks[2]! });
    complete(response.text);
  });
  const cancel = bridge.cancelResponse.bind(bridge);
  bridge.cancelResponse = requestId => {
    cancel(requestId);
    seen.events.push('cancel');
    bridge.emit({ requestId, type: 'completed', text: 'late-answer' });
  };
  seen.cancelled = bridge.cancelled;
  return createChatGPTPlanProvider({
    bridge,
    issuedClientID: 'synthetic',
    model: bridge.models[0]!,
  });
}

function api(id: ApiKeyProviderId, mode: EvidenceMode, seen: Observation) {
  const native = observeBridge();
  const tool = toolReply(id, lookup);
  native.start.mockImplementation(
    (requestId: string, _url, _headers, body: string) => {
      seen.bodies.push(JSON.parse(body));
      seen.streamIds.push(requestId);
      const emit = (frame: unknown) =>
        deliverPacket(requestId, streamFrame(frame));
      if (seen.bodies.length > 1)
        textFrames(id, [reply('grounded', ['evidence']).text]).forEach(emit);
      else if (mode === 'direct') tool.frames.forEach(emit);
      else {
        const { chunks } = firstEvidenceAnswer(mode);
        seen.events.push('kind');
        if (mode === 'grounded' || mode === 'kind-only') {
          textFrames(id, chunks.slice(0, 2), 'pending').forEach(emit);
          return;
        }
        seen.events.push('answer');
        textFrames(id, chunks).forEach(emit);
      }
      deliverPacket(requestId, { type: 'end' });
    },
  );
  native.cancel.mockImplementation((requestId: string) => {
    seen.cancelled.push(requestId);
    seen.events.push('cancel');
    for (const frame of tool.frames)
      deliverPacket(requestId, streamFrame(frame));
    deliverPacket(requestId, { type: 'end' });
  });
  return createApiKeyLanguageModelProvider({
    descriptor: apiKeyProviderDescriptor(id)!,
    modelId: 'synthetic-model',
    catalogModel: {
      id: 'synthetic-model',
      displayName: 'Synthetic',
      reportOutputMaximum: 23_456,
    },
    modelDisplayName: 'Synthetic',
    requestKey: async () => streamKey,
    // Guided requests outside the early-stop decision use the complete
    // endpoint: the required lookup, then the answer after its tool result.
    transport: async request => {
      const body = request.body!;
      seen.bodies.push(JSON.parse(body));
      if (/"tool_result"|"functionResponse"/u.test(body))
        return {
          status: 200,
          json: textReply(id, reply('grounded', ['evidence']).text),
        };
      seen.events.push('required');
      return { status: 200, json: tool.json };
    },
  });
}

/** Run the production adapters with their own deterministic transport doubles.
 * Capture the authorized contract and the serialized vendor request separately. */
export function orderedAdapter(route: Route, mode: EvidenceMode = 'grounded') {
  if (route === 'Apple Intelligence' || route === 'Private Cloud Compute') {
    const fixture = streamedEvidenceFixture(
      mode,
      route === 'Private Cloud Compute',
    );
    return {
      ...fixture,
      cancelled: fixture.native.cancelled,
      get bodies() {
        return fixture.requests.map(request => serializeAppleRequest(request));
      },
    };
  }
  const seen: Observation = {
    events: [],
    streamIds: [],
    cancelled: [],
    bodies: [],
  };
  const requests: LanguageModelRequest[] = [];
  const adapter =
    route === 'ChatGPT' ? plan(mode, seen) : api(route, mode, seen);
  const provider: LanguageModelProvider = {
    ...adapter,
    stream(request, options) {
      requests.push(request);
      return adapter.stream!(request, options);
    },
    generate(request, options) {
      requests.push(request);
      return adapter.generate(request, options);
    },
  };
  return { ...evidenceWorkflow(provider, mode, true), ...seen, requests };
}
