import type {
  LanguageModelProvider,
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
import { conversationWorkflowContext } from '../conversationWorkflowContext';

export const lookup = {
  id: 'read-synthetic',
  name: 'search_records',
  arguments: { query: 'synthetic' },
};
const selection: LanguageModelResponse = {
  text: '',
  toolCalls: [lookup],
  finishReason: 'tool_calls',
};
export type EvidenceMode =
  | 'grounded'
  | 'kind-only'
  | 'conversation'
  | 'direct'
  | 'reversed'
  | 'unreadable';
export const discarded = 'discarded-prefix';
export function reply(
  kind: 'conversation' | 'grounded',
  citations: string[],
  reversed = false,
) {
  const answer =
    kind === 'grounded' && !citations.length
      ? discarded + '-end'
      : '합성 답변이에요.';
  const output = {
    type: 'result',
    value: reversed
      ? { answer, answerKind: kind, a2uiFrames: [] }
      : { answerKind: kind, answer, a2uiFrames: [] },
    citations,
  };
  return {
    text: JSON.stringify(output),
    structuredOutput: output,
    toolCalls: [],
    finishReason: 'complete',
  } satisfies LanguageModelResponse;
}

/** A split closing quote distinguishes a prefix from a decision. The
 * invalid-to-inspect case is valid JSON beyond the bounded lookahead. */
export function firstEvidenceAnswer(mode: Exclude<EvidenceMode, 'direct'>) {
  const kind = mode === 'conversation' ? mode : 'grounded';
  const response = reply(kind, [], mode === 'reversed');
  const text = (mode === 'unreadable' ? ' '.repeat(1025) : '') + response.text;
  const before = text.indexOf(
    '"',
    text.indexOf('"answerKind":"') + '"answerKind":"'.length,
  );
  const after =
    mode === 'grounded'
      ? text.indexOf(discarded) + discarded.length
      : before + 1;
  const chunks = [
    text.slice(0, before),
    text.slice(before, after),
    text.slice(after),
  ];
  return { chunks, response: { ...response, text } };
}

// The generator advances only when the adapter requests another packet. Its
// next read would write the answer, so cancellation order needs no wall clock.
export function streamedEvidenceFixture(
  mode: EvidenceMode = 'grounded',
  remote = false,
  afterKind?: () => void,
) {
  const native = new FakeNativeBridge();
  const requests: LanguageModelRequest[] = [];
  const events: string[] = [];
  const streamIds: string[] = [];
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
      streamIds.push(id);
      requests.push(request);
      if (requests.length > 1) {
        yield { type: 'completed', response: reply('grounded', ['evidence']) };
        return;
      }
      if (mode === 'direct') {
        yield { type: 'completed', response: selection };
        return;
      }
      const { chunks, response } = firstEvidenceAnswer(mode);
      let terminal = false;
      try {
        yield { type: 'snapshot', text: chunks[0]! };
        events.push('kind');
        afterKind?.();
        yield { type: 'snapshot', text: chunks.slice(0, 2).join('') };
        events.push('answer');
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
  return {
    ...evidenceWorkflow(provider, mode, remote),
    bridge,
    events,
    streamIds,
    requests,
    native,
  };
}

/** Every adapter sees the same scoped records and the real task selector. */
export function evidenceWorkflow(
  provider: LanguageModelProvider,
  mode: EvidenceMode,
  remote: boolean,
) {
  const question =
    mode === 'conversation' ? '안녕하세요.' : '기록을 확인해 주세요.';
  const { options, search } = boundedSearchFixture(true);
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
    // Use the same context-dependent schema as the ordinary composer.
    context: conversationWorkflowContext(fresh),
    initialEvidence: options.initialEvidence,
  };
  return {
    run,
    search,
    fresh,
    lookup,
    question,
  };
}
