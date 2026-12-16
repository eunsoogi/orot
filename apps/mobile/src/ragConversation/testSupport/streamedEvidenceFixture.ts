import type {
  LanguageModelRequest,
  LanguageModelResponse,
} from '@orot/model-runtime';
import {
  AppleFoundationModelsProvider,
  type AppleFoundationModelsNativeBridge,
  type AppleNativeStreamPacket,
} from '@orot/provider-apple';
import { boundedSearchFixture } from '../../../../../packages/agent-runtime/__tests__/multiAgent-standard-search-fixtures';
import { FakeNativeBridge } from '../../../../../packages/provider-apple/__tests__/providerTestSupport';
import { conversationTaskForRequest } from '../compactOrdinaryConversation';
import { fixture } from './conversationEnvelopeFixtures';

const lookup = {
  id: 'read-synthetic',
  name: 'search_records',
  arguments: { query: 'synthetic' },
};
const selection: LanguageModelResponse = {
  text: '',
  toolCalls: [lookup],
  finishReason: 'tool_calls',
};
export function reply(kind: 'conversation' | 'grounded', citations: string[]) {
  const output = {
    type: 'result',
    value: { answerKind: kind, answer: '합성 답변이에요.', a2uiFrames: [] },
    citations,
  };
  return {
    text: JSON.stringify(output),
    structuredOutput: output,
    toolCalls: [],
    finishReason: 'complete',
  } satisfies LanguageModelResponse;
}

// The generator advances only when the adapter requests another packet. Its
// next read would write the answer, so cancellation order needs no wall clock.
export function streamedEvidenceFixture(
  mode: 'grounded' | 'conversation' | 'direct' = 'grounded',
  remote = false,
  afterKind?: () => void,
) {
  const question =
    mode === 'conversation' ? '안녕하세요.' : '기록을 확인해 주세요.';
  const { options, search } = boundedSearchFixture(true);
  const native = new FakeNativeBridge();
  const requests: LanguageModelRequest[] = [];
  const events: string[] = [];
  const bridge: AppleFoundationModelsNativeBridge = {
    getAvailability: () => native.getAvailability(),
    cancel(id) {
      events.push('cancel');
      native.cancel(id);
    },
    async generate(request) {
      requests.push(request);
      if (request.toolChoice === 'required') {
        events.push('required');
        return selection;
      }
      return reply('grounded', ['evidence']);
    },
    async *stream(
      request,
      id,
      _window,
      _session,
      cancel,
    ): AsyncGenerator<AppleNativeStreamPacket> {
      requests.push(request);
      if (requests.length > 1) {
        yield { type: 'completed', response: reply('grounded', ['evidence']) };
        return;
      }
      if (mode === 'direct') {
        yield { type: 'completed', response: selection };
        return;
      }
      const prefix = '{"type":"result","value":{"answerKind":"';
      let terminal = false;
      try {
        yield { type: 'snapshot', text: prefix + 'grounded' };
        events.push('kind');
        afterKind?.();
        yield { type: 'snapshot', text: prefix + mode + '"' };
        events.push('answer');
        const response = reply(mode, []);
        yield { type: 'snapshot', text: response.text };
        terminal = true;
        yield { type: 'completed', response };
      } finally {
        // The app also releases an unfinished native stream on iterator return.
        if (!terminal) (cancel ?? (() => native.cancel(id)))();
      }
    },
  };
  const provider = new AppleFoundationModelsProvider(
    bridge,
    remote ? 'private-cloud-compute' : 'on-device',
  );
  const execution = {
    ...options.execution,
    providerId: provider.id,
    remoteProcessing: remote,
  };
  const base = fixture().options;
  const workflow = {
    ...base.workflow,
    provider,
    execution,
    tools: options.tools,
  };
  const fresh = { ...base, workflow, question, authoredCurrentRequest: true };
  const task = conversationTaskForRequest(fresh);
  const run = {
    ...workflow,
    task,
    request: question,
    initialEvidence: options.initialEvidence,
  };
  return {
    run,
    bridge,
    events,
    requests,
    native,
    search,
    fresh,
    lookup,
    question,
  };
}
